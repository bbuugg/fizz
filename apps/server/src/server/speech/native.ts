/**
 * 推理子进程的父进程侧：定位 runner、spawn、按 id 收发请求。
 *
 * 与 `packages/tools/src/sandbox` 的 windows runner 同一套范式：
 * - runner 是**随包分发的独立产物**（`speech/worker.mjs`），不是被主 bundle 内联的模块；
 * - 普通 node / 服务端用 `process.execPath` 直接跑它；
 * - Electron 打包态必须带 `ELECTRON_RUN_AS_NODE=1`（`process.execPath` 是 Electron 本体），
 *   且路径要换成 `app.asar.unpacked` 镜像 —— 子进程读不到 asar。
 *
 * ## 为什么要求「一次一个请求」
 *
 * 原生库对同一个模型**不允许并发推理**（内部是单推理槽）。这里用一条 promise 链把请求
 * 串起来：调用方随便并发，进进程前一定是一个接一个（服务层另有一层串行，
 * 这层是「同一进程内不许重叠」的硬保证）。
 *
 * ## 超时
 *
 * 原生层卡死不像 JS 那样能被 abort：`await` 一个永不来结果的 IPC 等于永久占住模型。
 * 所以每个请求都有超时，超时后**直接杀进程**（上层看到的是「推理失败」，
 * 下一次转写会重新 spawn + 重新加载，代价是几秒，但不会一直悬着）。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

/** 显式指定 runner 产物的环境变量（自定义部署 / 排障用） */
const WORKER_ENV = 'FIZZ_SPEECH_WORKER'

/**
 * runner 产物相对**当前 bundle** 的候选位置（与 win-sandbox 的候选顺序一致）：
 * - server：`apps/server/dist/index.js` → 同目录 `speech/worker.mjs`；
 * - desktop：`apps/desktop/out/main/index.js` → 上一层 `speech/worker.mjs`；
 * - vitest：源码 `apps/server/src/server/speech/native.ts` → 再上一层。
 */
const WORKER_CANDIDATES = [
  './speech/worker.mjs',
  '../speech/worker.mjs',
  '../../speech/worker.mjs'
] as const

/** runner 的实际路径（找不到 = 没构建，返回 undefined 让上层报「不可用」而不是崩） */
export function resolveSpeechWorkerEntry(): string | undefined {
  const override = process.env[WORKER_ENV]?.trim()
  if (override) return existsSync(override) ? override : undefined
  const here = dirname(fileURLToPath(import.meta.url))
  for (const candidate of WORKER_CANDIDATES) {
    const file = resolve(here, candidate)
    if (!existsSync(file)) continue
    // Electron 打包态：产物在 asar 里，子进程读不到 → 换 unpacked 镜像
    const unpacked = file.replace(/\.asar([\\/])/g, '.asar.unpacked$1')
    return existsSync(unpacked) ? unpacked : file
  }
  return undefined
}

/** 加载结果（服务层据此判断流式 / 长音频 / 词表能力） */
export interface SpeechModelLoadInfo {
  backend: string
  languages: string[]
  supportsStreaming: boolean
  supportsLongForm: boolean
  supportsTranslation: boolean
  supportsVocabulary: boolean
  maxAudioMs: number
}

export interface SpeechBeginOptions {
  streaming: boolean
  language?: string
  hints?: readonly string[]
  filterSilence: boolean
  vadPath?: string
}

/** 一次转写会话（一个模型进程内的上下文） */
export interface SpeechWorker {
  load(path: string, acceleration: 'auto' | 'cpu'): Promise<SpeechModelLoadInfo>
  begin(options: SpeechBeginOptions): Promise<{ streaming: boolean }>
  feed(pcm: Float32Array): Promise<{ committed: string; tentative: string } | null>
  finish(): Promise<string>
  reset(): Promise<void>
  /** 立刻杀掉（模型卸载 / 取消 / 进程退出） */
  kill(): void
  /** 进程还活着吗（服务层用它决定要不要重新 spawn） */
  readonly alive: boolean
}

/** 一次请求的超时：加载要读几百 MB，给足；推理本身按块跑，单块也有上限 */
const TIMEOUT_LOAD_MS = 180_000
const TIMEOUT_REQUEST_MS = 300_000

interface Pending {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/**
 * 起一个推理子进程。
 *
 * 同步返回句柄，进程本身异步就绪：第一个请求会等它 `spawn`（`spawn` 事件）后再发。
 */
export function spawnSpeechWorker(entry: string): SpeechWorker {
  const child: ChildProcess = spawn(process.execPath, [entry], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    // Float32Array 直传：默认（json）序列化会把它拆成普通对象，30 万个采样点就是 30 万个键
    serialization: 'advanced',
    env: {
      ...process.env,
      ...(process.versions.electron !== undefined ? { ELECTRON_RUN_AS_NODE: '1' } : {})
    }
  })

  let alive = true
  let seq = 0
  let chain: Promise<unknown> = Promise.resolve()
  const pending = new Map<number, Pending>()

  const failAll = (error: Error): void => {
    for (const [id, entry_] of pending) {
      clearTimeout(entry_.timer)
      pending.delete(id)
      entry_.reject(error)
    }
  }

  const kill = (): void => {
    alive = false
    failAll(new Error('语音推理进程已结束'))
    if (!child.killed) {
      try {
        child.kill()
      } catch {
        // 已经没了
      }
    }
  }

  child.on('message', (message: unknown) => {
    if (typeof message !== 'object' || message === null) return
    const reply = message as { id?: number; ok?: boolean; error?: string }
    if (typeof reply.id !== 'number') return
    const entry_ = pending.get(reply.id)
    if (!entry_) return
    pending.delete(reply.id)
    clearTimeout(entry_.timer)
    if (reply.ok) entry_.resolve(reply as Record<string, unknown>)
    else entry_.reject(new Error(reply.error ?? '语音推理失败'))
  })
  child.on('error', (error) => {
    alive = false
    failAll(error instanceof Error ? error : new Error(String(error)))
  })
  child.on('exit', (code, signal) => {
    alive = false
    failAll(new Error(`语音推理进程退出（${signal ?? code}）`))
  })

  /** 发一条请求：内部串行，超时就杀进程（原生层卡死后没有别的解法） */
  const request = (
    body: Record<string, unknown>,
    timeoutMs = TIMEOUT_REQUEST_MS
  ): Promise<Record<string, unknown>> => {
    const next = chain.then(
      () =>
        new Promise<Record<string, unknown>>((resolveRequest, rejectRequest) => {
          if (!alive || !child.connected) {
            rejectRequest(new Error('语音推理进程已结束'))
            return
          }
          const id = ++seq
          const timer = setTimeout(() => {
            pending.delete(id)
            rejectRequest(new Error('语音推理超时（已结束该进程，下次转写会重新加载模型）'))
            kill()
          }, timeoutMs)
          pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer })
          try {
            child.send({ id, ...body } as never, (error) => {
              if (!error) return
              const entry_ = pending.get(id)
              if (!entry_) return
              pending.delete(id)
              clearTimeout(entry_.timer)
              rejectRequest(error)
            })
          } catch (error) {
            pending.delete(id)
            clearTimeout(timer)
            rejectRequest(error instanceof Error ? error : new Error(String(error)))
          }
        })
    )
    // 一条失败不影响后面的请求（链本身只用来排队，不传递失败）
    chain = next.catch(() => undefined)
    return next
  }

  return {
    get alive() {
      return alive
    },
    async load(path, acceleration) {
      const reply = await request({ kind: 'load', path, acceleration }, TIMEOUT_LOAD_MS)
      return {
        backend: String(reply.backend ?? ''),
        languages: Array.isArray(reply.languages) ? (reply.languages as string[]) : [],
        supportsStreaming: reply.supportsStreaming === true,
        supportsLongForm: reply.supportsLongForm === true,
        supportsTranslation: reply.supportsTranslation === true,
        supportsVocabulary: reply.supportsVocabulary === true,
        maxAudioMs: typeof reply.maxAudioMs === 'number' ? reply.maxAudioMs : 0
      }
    },
    async begin(options) {
      const reply = await request({
        kind: 'begin',
        streaming: options.streaming,
        filterSilence: options.filterSilence,
        ...(options.language ? { language: options.language } : {}),
        ...(options.hints ? { hints: [...options.hints] } : {}),
        ...(options.vadPath ? { vadPath: options.vadPath } : {})
      })
      return { streaming: reply.streaming === true }
    },
    async feed(pcm) {
      const reply = await request({ kind: 'feed', pcm })
      const preview = reply.preview as { committed: string; tentative: string } | null | undefined
      return preview ?? null
    },
    async finish() {
      const reply = await request({ kind: 'finish' })
      return typeof reply.text === 'string' ? reply.text : ''
    },
    async reset() {
      await request({ kind: 'reset' }, 15_000)
    },
    kill
  }
}
