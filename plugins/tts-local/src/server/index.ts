/** Optional local ONNX speech synthesis provider. Native inference is isolated in worker.mjs. */
import { createHash } from 'node:crypto'
import { fork, type ChildProcess } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { mkdir, open, rename, rm, unlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODELS, type LocalTtsModel } from './catalog'
import { messages } from '../locales'

type Translate = (key: string, vars?: Record<string, string | number>) => string

const MAX_TEXT_CHARS = 1200
const MIN_RATE = -50
const MAX_RATE = 100
const MODEL_IDLE_UNLOAD_MS = 15 * 60_000
const WORKER_TIMEOUT_MS = 300_000
const WORKER_FILE = fileURLToPath(new URL('./worker.mjs', import.meta.url))
const CANONICAL_HF = 'https://huggingface.co'
const DOWNLOAD_BASES: Record<string, string> = {
  'hf-mirror': 'https://hf-mirror.com',
  huggingface: CANONICAL_HF
}
const DEFAULT_DOWNLOAD_SOURCE = 'hf-mirror'

type Config = Record<string, unknown>
type ModelState = { selectedId?: string; downloadSource?: string; voices?: Record<string, string> }
type Progress = { modelId: string; receivedBytes: number; totalBytes: number; percent: number }

interface TtsSynthesizeOptions {
  text: string
  voice?: string
  language?: string
  rate?: number
  pitch?: number
  volume?: number
  format?: string
}

interface TtsHostContext {
  signal: AbortSignal
  log(level: 'info' | 'warn' | 'error', message: string): void
}

interface PluginContext {
  has?(name: string): boolean
  i18n: { provide(messages: unknown): void; t: Translate }
  inject(deps: string[], cb: (ctx: any) => void | (() => void)): unknown
  logger: { warn(...args: unknown[]): void }
}

function validDownloadSource(value: unknown): string | undefined {
  return typeof value === 'string' && value in DOWNLOAD_BASES ? value : undefined
}

/** 下载源只换主机名；仓库路径与固定 revision 仍来自 catalog，每个文件按 SHA-256 校验。 */
function downloadUrl(model: LocalTtsModel, source: unknown, filePath: string): string {
  const base = DOWNLOAD_BASES[validDownloadSource(source) ?? DEFAULT_DOWNLOAD_SOURCE]!
  return `${base}/${model.repo}/resolve/${model.revision}/${filePath}`
}

function validModel(id: unknown): LocalTtsModel | undefined {
  return MODELS.find((model) => model.id === id)
}

function readSettings(config?: Config): { rate: number } {
  const raw = typeof config?.rate === 'number' ? config.rate : Number(config?.rate)
  const rate = Number.isFinite(raw) ? Math.max(MIN_RATE, Math.min(MAX_RATE, Math.round(raw))) : 0
  return { rate }
}

/** 音色 id → speaker id；Kokoro 用音色名，VITS 用说话人编号，找不到返回 undefined */
function voiceSid(model: LocalTtsModel, value: unknown): number | undefined {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return undefined
  const named = model.voices.find((voice) => voice.id === text)
  if (named) return named.sid
  if (/^\d+$/.test(text)) {
    const sid = Number(text)
    if (model.voices.some((voice) => voice.sid === sid)) return sid
  }
  return undefined
}

function resolveVoice(model: LocalTtsModel, requested: unknown, saved: unknown): number {
  return voiceSid(model, requested)
    ?? voiceSid(model, saved)
    ?? voiceSid(model, model.defaultVoice)
    ?? model.voices[0]?.sid
    ?? 0
}

function resolveSynthesis(
  model: LocalTtsModel,
  options: { voice?: string; rate?: number },
  savedVoice: unknown,
  settings: { rate: number }
): { sid: number; speed: number } {
  const sid = resolveVoice(model, options.voice, savedVoice)
  const rate = typeof options.rate === 'number' && Number.isFinite(options.rate)
    ? Math.max(MIN_RATE, Math.min(MAX_RATE, Math.round(options.rate)))
    : settings.rate
  return { sid, speed: Math.max(0.5, Math.min(2, 1 + rate / 100)) }
}

function abortError(): Error {
  const error = new Error('本地语音合成已取消')
  error.name = 'AbortError'
  return error
}

function workerThreads(): number {
  const cores = typeof availableParallelism === 'function' ? availableParallelism() : 4
  return Math.max(1, Math.min(8, cores - 1))
}

/**
 * Linux 下要区分 glibc / musl 才需要读 `process.report.getReport()`。
 *
 * 这个调用在 Windows 上单次要 4~5 秒且**同步阻塞主进程**；插件 apply 是在服务端主线程里
 * 跑的，每次拉插件清单 / 合成 provider 清单都会 apply 一遍，直接冻结整个应用。
 * 因此非 Linux 短路不读，Linux 也只读一次并缓存。
 */
let linuxGlibc: boolean | undefined
function nativeSupported(): boolean {
  const supported =
    (process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch)) ||
    (process.platform === 'win32' && ['x64', 'ia32', 'arm64'].includes(process.arch)) ||
    (process.platform === 'linux' && ['arm64', 'x64'].includes(process.arch))
  if (!supported) return false
  if (process.platform !== 'linux') return true
  if (linuxGlibc === undefined) {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined
    linuxGlibc = Boolean(report?.header?.glibcVersionRuntime)
  }
  return linuxGlibc
}

/** macOS / Linux 的预编译包需要把平台包目录放进动态库搜索路径 */
function nativeLibraryDir(): string | undefined {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return undefined
  try {
    const req = createRequire(import.meta.url)
    const pkg = req.resolve('sherpa-onnx-node/package.json')
    return join(dirname(pkg), '..', `sherpa-onnx-${process.platform}-${process.arch}`)
  } catch {
    return undefined
  }
}

function unsupportedMessage(tr: Translate): string {
  return tr('当前平台 {platform} 没有可用的本地推理原生包', { platform: `${process.platform}-${process.arch}` })
}

function modelDir(storageDir: string, model: LocalTtsModel): string {
  return join(storageDir, 'models', model.id)
}

async function downloadFile(
  url: string,
  path: string,
  file: LocalTtsModel['files'][number],
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
  tr: Translate
): Promise<void> {
  const part = `${path}.part`
  let response: Response
  try {
    response = await fetch(url, { signal, redirect: 'follow' })
  } catch (error) {
    if (signal.aborted) throw new Error(tr('模型下载已取消'))
    const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause
    const detail = cause?.code || cause?.message
    throw new Error(tr('模型下载请求失败：{error}{detail}。请检查网络，或在「设置 → 插件 → 本地语音合成」切换下载源', {
      error: error instanceof Error ? error.message : String(error),
      detail: detail ? `（${detail}）` : ''
    }))
  }
  if (!response.ok || !response.body) throw new Error(tr('模型下载失败（HTTP {status}）', { status: response.status }))
  await mkdir(dirname(path), { recursive: true })
  const handle = await open(part, 'w')
  const hash = createHash('sha256')
  let received = 0
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if (signal.aborted) throw new Error(tr('模型下载已取消'))
      const data = Buffer.from(chunk)
      hash.update(data)
      await handle.write(data)
      received += data.byteLength
      onBytes(data.byteLength)
    }
    await handle.close()
    if (received !== file.bytes) {
      throw new Error(tr('模型文件大小不符：{name} 期望 {expected} 字节，收到 {received} 字节', {
        name: file.path,
        expected: file.bytes,
        received
      }))
    }
    if (hash.digest('hex') !== file.sha256) throw new Error(tr('模型 SHA-256 校验失败，已拒绝安装'))
    await rename(part, path)
  } catch (error) {
    await handle.close().catch(() => undefined)
    await unlink(part).catch(() => undefined)
    if (signal.aborted) throw new Error(tr('模型下载已取消'))
    throw error
  }
}

async function downloadModel(
  model: LocalTtsModel,
  source: string,
  dir: string,
  signal: AbortSignal,
  progress: (value: Progress) => void,
  tr: Translate
): Promise<void> {
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  let receivedBytes = 0
  let lastPercent = -1
  const emit = (force = false): void => {
    const percent = Math.min(100, Math.floor(receivedBytes / model.bytes * 100))
    if (!force && percent === lastPercent) return
    lastPercent = percent
    progress({ modelId: model.id, receivedBytes, totalBytes: model.bytes, percent })
  }
  try {
    for (const file of model.files) {
      if (signal.aborted) throw new Error(tr('模型下载已取消'))
      await downloadFile(
        downloadUrl(model, source, file.path),
        join(dir, file.path),
        file,
        signal,
        (bytes) => { receivedBytes += bytes; emit() },
        tr
      )
    }
    emit(true)
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

export default {
  name: '本地语音合成',
  apply(ctx: PluginContext, config?: Config) {
    if (ctx.has?.('i18n')) ctx.i18n.provide(messages)
    // 模型、音色与下载源由插件设置面板管理（RPC + 插件存储）；语速使用静态设置项。
    ctx.inject(['tts', 'rpc', 'storage', 'stream'], (c) => {
      const tr: Translate = ctx.has?.('i18n') ? (key, vars) => ctx.i18n.t(key, vars) : (key, vars) => {
        const template = (messages.zh as Record<string, string>)[key] ?? key
        return vars ? template.replace(/\{(\w+)\}/g, (m: string, k: string) => (k in vars ? String(vars[k]) : m)) : template
      }
      // 先抓住服务实例：下载是长任务，挂载它的 context 可能在完成前被回收（改设置 /
      // 重建运行时），之后再走 `c.tts` 会抛「服务未提供」。实例本身仍可安全调用。
      const ttsService = c.tts as { register(input: unknown): () => void; refresh(): void }
      const storage = c.storage as { dir: string; resolve(rel: string): string; writeJson(rel: string, value: unknown): Promise<void> }
      const stream = c.stream as { emit(event: string, data?: unknown): void }
      const storageDir = storage.dir
      const stateFile = storage.resolve('local-tts.json')
      const controllers = new Map<string, AbortController>()
      /** 同一模型的下载任务链：取消后立即重下时等旧任务清理完再开始，避免文件系统竞态 */
      const downloadTasks = new Map<string, Promise<void>>()
      const downloadProgress = new Map<string, Progress>()
      let ttsDispose: (() => void) | undefined
      let child: ChildProcess | undefined
      let workerDir: string | undefined
      let idleTimer: NodeJS.Timeout | undefined
      let nextRequestId = 0
      let queue: Promise<unknown> = Promise.resolve()
      const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: NodeJS.Timeout }>()

      const readState = (): ModelState => {
        let raw: Record<string, unknown> = {}
        try { raw = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown> } catch {}
        const voices: Record<string, string> = {}
        if (raw.voices && typeof raw.voices === 'object' && !Array.isArray(raw.voices)) {
          for (const [modelId, voice] of Object.entries(raw.voices as Record<string, unknown>)) {
            if (typeof voice === 'string' && validModel(modelId)) voices[modelId] = voice
          }
        }
        return {
          selectedId: validModel(raw.selectedId)?.id,
          downloadSource: validDownloadSource(raw.downloadSource),
          voices
        }
      }
      // 状态文件是整份读改写：下载完成回写与设置 / 选模型 / 删模型并发时串行执行，避免互相覆盖。
      let stateWrite: Promise<void> = Promise.resolve()
      const updateState = (mutate: (state: ModelState) => ModelState): Promise<void> => {
        const run = stateWrite.then(async () => {
          await storage.writeJson('local-tts.json', mutate(readState()))
        })
        stateWrite = run.catch(() => undefined)
        return run
      }
      const savedVoice = (model: LocalTtsModel, state = readState()): string | undefined => state.voices?.[model.id]
      const effectiveSource = (state = readState()): string =>
        validDownloadSource(state.downloadSource) ?? DEFAULT_DOWNLOAD_SOURCE
      const installed = (model: LocalTtsModel): boolean => {
        const dir = modelDir(storageDir, model)
        try {
          return model.files.every((file) => {
            const info = statSync(join(dir, file.path))
            return info.isFile() && info.size === file.bytes
          })
        } catch { return false }
      }
      const effectiveModel = (): LocalTtsModel | undefined => validModel(readState().selectedId)
      const emit = (event: string, data: unknown): void => {
        try { stream.emit(event, data) } catch {}
      }
      const stopWorker = (): void => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = undefined
        child?.kill()
        child = undefined
        workerDir = undefined
        for (const entry of pending.values()) {
          clearTimeout(entry.timer)
          entry.reject(new Error('本地推理进程已结束'))
        }
        pending.clear()
      }
      const request = (message: Record<string, unknown>, signal?: AbortSignal): Promise<any> => {
        const run = queue.then(() => new Promise<any>((resolve, reject) => {
          if (signal?.aborted) return reject(abortError())
          if (!child?.connected) return reject(new Error('本地推理进程不可用'))
          const id = ++nextRequestId
          const timer = setTimeout(() => {
            pending.delete(id)
            stopWorker()
            reject(new Error('本地推理超时，已重启隔离进程'))
          }, WORKER_TIMEOUT_MS)
          pending.set(id, { resolve, reject, timer })
          try {
            child.send({ ...message, id }, (error) => {
              if (!error) return
              const entry = pending.get(id)
              if (!entry) return
              pending.delete(id)
              clearTimeout(entry.timer)
              reject(error)
            })
          } catch (error) {
            pending.delete(id)
            clearTimeout(timer)
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        }))
        queue = run.catch(() => undefined)
        return run
      }
      const ensureWorker = async (model: LocalTtsModel, dir: string): Promise<void> => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = undefined
        if (!child?.connected || workerDir !== dir) {
          stopWorker()
          const env: Record<string, string | undefined> = {
            ...process.env,
            ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {})
          }
          const libraryDir = nativeLibraryDir()
          if (libraryDir) {
            const key = process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH'
            env[key] = [libraryDir, env[key]].filter(Boolean).join(':')
          }
          const spawned = fork(WORKER_FILE, [], {
            execPath: process.execPath,
            execArgv: [],
            serialization: 'advanced',
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            env: env as NodeJS.ProcessEnv
          })
          child = spawned
          spawned.on('message', (message: any) => {
            if (!message || typeof message.id !== 'number') return
            const entry = pending.get(message.id)
            if (!entry) return
            pending.delete(message.id)
            clearTimeout(entry.timer)
            message.ok ? entry.resolve(message.result) : entry.reject(new Error(String(message.error ?? '本地推理失败')))
          })
          spawned.on('exit', () => { if (child === spawned) stopWorker() })
          workerDir = dir
          await request({
            kind: 'load',
            dir,
            modelKind: model.kind,
            modelFile: model.modelFile,
            tokensFile: model.tokensFile,
            voicesFile: model.voicesFile,
            lexiconFiles: model.lexiconFiles,
            ruleFsts: model.ruleFsts,
            threads: workerThreads()
          })
        }
      }
      const scheduleIdleUnload = (): void => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          idleTimer = undefined
          stopWorker()
        }, MODEL_IDLE_UNLOAD_MS)
        idleTimer.unref?.()
      }
      const selected = effectiveModel()
      const supported = nativeSupported()
      const settings = readSettings(config)
      ttsDispose = ttsService.register({
        id: 'local',
        name: tr('本地离线模型'),
        description: tr('在本机运行，不将文本发送到云端'),
        capabilities: {
          streaming: false,
          formats: ['wav'],
          languages: selected ? [...selected.languages] : ['zh', 'en'],
          maxTextChars: MAX_TEXT_CHARS
        },
        configured: supported && !!selected && installed(selected),
        missingReason: !supported
          ? unsupportedMessage(tr)
          : selected ? tr('请在「设置 → 插件 → 本地语音合成」下载 {name}', { name: tr(selected.name) }) : tr('请先下载并选择本地模型'),
        test: async (host: TtsHostContext) => {
          if (!nativeSupported()) throw new Error(unsupportedMessage(tr))
          const current = effectiveModel()
          if (!current || !installed(current)) throw new Error(tr('请先下载并选择本地模型'))
          const sid = resolveVoice(current, undefined, savedVoice(current))
          const abort = (): void => { stopWorker() }
          host.signal.addEventListener('abort', abort, { once: true })
          try {
            await ensureWorker(current, modelDir(storageDir, current))
            const result = await request({ kind: 'synthesize', text: '你好，这是一次语音合成测试。', sid, speed: 1 }, host.signal)
            if (!result?.wav?.byteLength) throw new Error(tr('本地推理返回了空音频'))
            return tr('模型已加载：{name}', { name: tr(current.name) })
          } catch (error) {
            stopWorker()
            if (host.signal.aborted) throw abortError()
            throw error
          } finally {
            host.signal.removeEventListener('abort', abort)
            scheduleIdleUnload()
          }
        },
        synthesize: async (options: TtsSynthesizeOptions, host: TtsHostContext) => {
          if (!nativeSupported()) throw new Error(unsupportedMessage(tr))
          const current = effectiveModel()
          if (!current || !installed(current)) throw new Error(tr('请先下载并选择本地模型'))
          const { sid, speed } = resolveSynthesis(current, options, savedVoice(current), settings)
          const abort = (): void => { stopWorker() }
          host.signal.addEventListener('abort', abort, { once: true })
          try {
            await ensureWorker(current, modelDir(storageDir, current))
            const result = await request({ kind: 'synthesize', text: options.text, sid, speed }, host.signal)
            if (host.signal.aborted) throw abortError()
            if (!result?.wav?.byteLength) throw new Error(tr('本地推理返回了空音频'))
            host.log('info', `本地语音合成完成：${options.text.length} 字，sid=${result.sid ?? sid}，speed=${speed.toFixed(2)}，时长 ${Number(result.durationSec ?? 0).toFixed(1)}s`)
            return {
              base64: Buffer.from(result.wav).toString('base64'),
              mime: 'audio/wav',
              format: 'wav'
            }
          } catch (error) {
            if (host.signal.aborted) throw abortError()
            throw error
          } finally {
            host.signal.removeEventListener('abort', abort)
            scheduleIdleUnload()
          }
        }
      })

      c.rpc.handle('models.list', async () => {
        const state = readState()
        const current = validModel(state.selectedId)
        const currentVoice = current
          ? (current.voices.find((voice) => voice.id === savedVoice(current, state)) ?? current.voices.find((voice) => voice.id === current.defaultVoice) ?? current.voices[0])
          : undefined
        return {
          selectedId: current?.id ?? '',
          downloadSource: effectiveSource(state),
          voice: currentVoice?.id ?? '',
          models: MODELS.map((model) => ({
            id: model.id,
            name: tr(model.name),
            description: tr(model.description),
            license: model.license,
            recommended: model.recommended,
            bytes: model.bytes,
            languages: [...model.languages],
            voices: model.voices.map((voice) => ({
              id: voice.id,
              label: tr(voice.label, voice.vars)
            })),
            defaultVoice: model.defaultVoice,
            installed: installed(model),
            download: downloadProgress.get(model.id) ?? null
          }))
        }
      })
      c.rpc.handle('settings.save', async (payload: any) => {
        const source = validDownloadSource(payload?.downloadSource)
        if (!source) throw new Error(tr('未知的模型下载源'))
        await updateState((state) => ({ ...state, downloadSource: source }))
        return { ok: true }
      })
      c.rpc.handle('voice.save', async (payload: any) => {
        let modelId = ''
        await updateState((state) => {
          const current = validModel(state.selectedId)
          if (!current) throw new Error(tr('请先下载并选择本地模型'))
          const voice = current.voices.find((item) => item.id === payload?.voice)
          if (!voice) throw new Error(tr('未知的音色'))
          modelId = current.id
          return {
            ...state,
            voices: { ...(state.voices ?? {}), [current.id]: voice.id }
          }
        })
        emit('models-changed', { modelId })
        return { ok: true }
      })
      c.rpc.handle('models.download', async (payload: any) => {
        const model = validModel(payload?.modelId)
        if (!model) throw new Error(tr('未知的本地模型'))
        if (controllers.has(model.id)) return { started: true }
        const controller = new AbortController()
        controllers.set(model.id, controller)
        const isCurrent = (): boolean => controllers.get(model.id) === controller
        const previous = downloadTasks.get(model.id)
        let task: Promise<void>
        task = (previous ?? Promise.resolve())
          .catch(() => undefined)
          .then(() => downloadModel(model, effectiveSource(), modelDir(storageDir, model), controller.signal, (progress) => {
            if (!isCurrent()) return
            downloadProgress.set(model.id, progress)
            emit('model-progress', progress)
          }, tr))
          .then(async () => {
            // 已被取消或被新下载取代：旧任务不再回写状态 / 进度
            if (!isCurrent() || controller.signal.aborted) return
            await updateState((state) => ({ ...state, selectedId: model.id }))
            if (!isCurrent() || controller.signal.aborted) return
            // 模型文件是插件自己管理的状态，不进宿主指纹：主动让宿主重建 provider 清单，
            // 否则设置页 / 输入框会一直认为「未配置」。
            ttsService.refresh()
            emit('models-changed', { modelId: model.id })
            const complete = { modelId: model.id, receivedBytes: model.bytes, totalBytes: model.bytes, percent: 100 }
            downloadProgress.set(model.id, complete)
            emit('model-progress', complete)
          })
          .catch((error) => {
            if (!isCurrent()) return
            downloadProgress.delete(model.id)
            if (controller.signal.aborted) {
              emit('models-changed', { modelId: model.id })
            } else {
              emit('model-error', { modelId: model.id, message: error instanceof Error ? error.message : String(error) })
            }
          })
          .finally(() => {
            // 旧任务收尾时不能误删取消后重新发起的新 controller / 新任务
            if (controllers.get(model.id) === controller) controllers.delete(model.id)
            if (downloadTasks.get(model.id) === task) downloadTasks.delete(model.id)
          })
        downloadTasks.set(model.id, task)
        void task
        return { started: true }
      })
      c.rpc.handle('models.cancel', (payload: any) => {
        const id = String(payload?.modelId ?? '')
        const controller = controllers.get(id)
        downloadProgress.delete(id)
        if (controller) {
          // 立即移出活动表：取消后马上重新下载不会被误判为「已在下载」
          controllers.delete(id)
          controller.abort()
          emit('models-changed', { modelId: id })
        }
        return { ok: true }
      })
      c.rpc.handle('models.select', async (payload: any) => {
        const model = validModel(payload?.modelId)
        if (!model || !installed(model)) throw new Error(tr('模型尚未下载完成'))
        await updateState((state) => ({ ...state, selectedId: model.id }))
        ttsService.refresh()
        emit('models-changed', { modelId: model.id })
        return { ok: true }
      })
      c.rpc.handle('models.remove', async (payload: any) => {
        const model = validModel(payload?.modelId)
        if (!model) throw new Error(tr('未知的本地模型'))
        controllers.get(model.id)?.abort()
        const dir = modelDir(storageDir, model)
        if (workerDir === dir) stopWorker()
        await rm(dir, { recursive: true, force: true })
        await updateState((state) => (state.selectedId === model.id ? { ...state, selectedId: '' } : state))
        ttsService.refresh()
        emit('models-changed', { modelId: model.id })
        return { ok: true }
      })
      return () => {
        for (const controller of controllers.values()) controller.abort()
        stopWorker()
        ttsDispose?.()
      }
    })
  }
}

/** 纯函数暴露给测试：下载源只替换主机名，仓库路径与固定 revision 不变 */
export const __internals = { downloadUrl, readSettings, resolveVoice, resolveSynthesis }
