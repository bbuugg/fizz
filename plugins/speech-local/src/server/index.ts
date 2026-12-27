/** Optional local speech provider (GGUF via transcribe-cpp, streaming via sherpa-onnx). Native inference is isolated in worker.mjs. */
import { createHash } from 'node:crypto'
import { fork, type ChildProcess } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { mkdir, open, rename, rm, unlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODELS, type LocalSpeechFile, type LocalSpeechModel } from './catalog'
import { messages } from '../locales'

type Translate = (key: string, vars?: Record<string, string | number>) => string

const MAX_DURATION_SEC = 300
const MODEL_IDLE_UNLOAD_MS = 15 * 60_000
const WORKER_FILE = fileURLToPath(new URL('./worker.mjs', import.meta.url))
const CANONICAL_HF = 'https://huggingface.co'
const DOWNLOAD_BASES: Record<string, string> = {
  'hf-mirror': 'https://hf-mirror.com',
  huggingface: CANONICAL_HF
}
const DEFAULT_DOWNLOAD_SOURCE = 'hf-mirror'
type ModelState = { selectedId?: string; downloadSource?: string }
type Progress = { modelId: string; receivedBytes: number; totalBytes: number; percent: number }

function validDownloadSource(value: unknown): string | undefined {
  return typeof value === 'string' && value in DOWNLOAD_BASES ? value : undefined
}

/** 下载源只换主机名；仓库路径与固定 revision 仍来自 catalog，文件按 SHA-256 校验。 */
function downloadUrl(model: LocalSpeechModel, source: unknown, filePath?: string): string {
  const base = DOWNLOAD_BASES[validDownloadSource(source) ?? DEFAULT_DOWNLOAD_SOURCE]!
  if (model.engine === 'sherpa-onnx') {
    if (!filePath) throw new Error('缺少模型文件名')
    return `${base}/${model.repo}/resolve/${model.revision}/${filePath}`
  }
  return model.url.replace(CANONICAL_HF, base)
}

interface PluginContext {
  has?(name: string): boolean
  i18n: { provide(messages: unknown): void; t: Translate }
  inject(deps: string[], cb: (ctx: any) => void | (() => void)): unknown
  logger: { warn(...args: unknown[]): void }
}

function validModel(id: unknown): LocalSpeechModel | undefined {
  return MODELS.find((model) => model.id === id)
}

/**
 * Linux 下要区分 glibc / musl 才需要读 `process.report.getReport()`。
 *
 * 这个调用在 Windows 上单次要 4~5 秒且**同步阻塞主进程**；插件 apply 是在服务端主线程里
 * 跑的，每次拉插件清单 / 语音 provider 清单都会 apply 一遍，直接冻结整个应用。
 * 因此非 Linux 短路不读，Linux 也只读一次并缓存。
 */
let linuxGlibc: boolean | undefined
function nativeSupported(): boolean {
  const supported =
    (process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch)) ||
    (process.platform === 'win32' && process.arch === 'x64') ||
    (process.platform === 'linux' && ['arm64', 'x64'].includes(process.arch))
  if (!supported) return false
  if (process.platform !== 'linux') return true
  if (linuxGlibc === undefined) {
    const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined
    linuxGlibc = Boolean(report?.header?.glibcVersionRuntime)
  }
  return linuxGlibc
}

/** macOS / Linux 的 sherpa-onnx 预编译包需要把平台包目录放进动态库搜索路径 */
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

function workerThreads(): number {
  const cores = typeof availableParallelism === 'function' ? availableParallelism() : 4
  return Math.max(1, Math.min(4, cores - 1))
}

function unsupportedMessage(tr: Translate): string {
  return tr('当前平台 {platform} 没有可用的本地推理原生包', { platform: `${process.platform}-${process.arch}` })
}

/** transcribe-cpp 是单文件模型（models/<filename>），sherpa-onnx 是多文件模型目录（models/<id>/）。 */
function modelTarget(storageDir: string, model: LocalSpeechModel): string {
  return model.engine === 'sherpa-onnx'
    ? join(storageDir, 'models', model.id)
    : join(storageDir, 'models', model.filename)
}

function modelFiles(model: LocalSpeechModel): readonly LocalSpeechFile[] {
  return model.engine === 'sherpa-onnx'
    ? model.files
    : [{ path: model.filename, bytes: model.bytes, sha256: model.sha256 }]
}

async function downloadFile(
  url: string,
  path: string,
  file: LocalSpeechFile,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
  tr: Translate
): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const part = `${path}.part`
  let response: Response
  try {
    response = await fetch(url, { signal, redirect: 'follow' })
  } catch (error) {
    if (signal.aborted) throw new Error(tr('模型下载已取消'))
    const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause
    const detail = cause?.code || cause?.message
    throw new Error(tr('模型下载请求失败：{error}{detail}。请检查网络，或在「设置 → 插件 → 本地语音识别」切换下载源', { error: error instanceof Error ? error.message : String(error), detail: detail ? `（${detail}）` : '' }))
  }
  if (!response.ok || !response.body) throw new Error(tr('模型下载失败（HTTP {status}）', { status: response.status }))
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
    if (received !== file.bytes) throw new Error(tr('模型下载不完整：期望 {expected} 字节，收到 {received} 字节', { expected: file.bytes, received }))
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
  model: LocalSpeechModel,
  source: string,
  target: string,
  signal: AbortSignal,
  progress: (value: Progress) => void,
  tr: Translate
): Promise<void> {
  let receivedBytes = 0
  let lastPercent = -1
  const report = (force = false): void => {
    const percent = Math.min(100, Math.floor(receivedBytes / model.bytes * 100))
    if (!force && percent === lastPercent) return
    lastPercent = percent
    progress({ modelId: model.id, receivedBytes, totalBytes: model.bytes, percent })
  }
  const onBytes = (bytes: number): void => {
    receivedBytes += bytes
    report()
  }
  if (model.engine === 'sherpa-onnx') {
    await rm(target, { recursive: true, force: true })
    await mkdir(target, { recursive: true })
    try {
      for (const file of model.files) {
        if (signal.aborted) throw new Error(tr('模型下载已取消'))
        await downloadFile(downloadUrl(model, source, file.path), join(target, file.path), file, signal, onBytes, tr)
      }
      report(true)
    } catch (error) {
      await rm(target, { recursive: true, force: true }).catch(() => undefined)
      if (signal.aborted) throw new Error(tr('模型下载已取消'))
      throw error
    }
    return
  }
  const [file] = modelFiles(model)
  await downloadFile(downloadUrl(model, source), target, file!, signal, onBytes, tr)
}

export default {
  name: '本地语音识别',
  apply(ctx: PluginContext) {
    if (ctx.has?.('i18n')) ctx.i18n.provide(messages)
    // 模型与下载源由插件设置面板管理（RPC + 插件存储）。
    ctx.inject(['speech', 'rpc', 'storage', 'stream'], (c) => {
      const tr: Translate = ctx.has?.('i18n') ? (key, vars) => ctx.i18n.t(key, vars) : (key, vars) => {
        const template = (messages.zh as Record<string, string>)[key] ?? key
        return vars ? template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : template
      }
      // 先抓住服务实例：下载是长任务，挂载它的 context 可能在完成前被回收（改设置 /
      // 重建运行时），之后再走 `c.speech` 会抛「服务未提供」。实例本身仍可安全调用。
      const speech = c.speech as { register(input: unknown): () => void; refresh(): void }
      const storage = c.storage as { dir: string; resolve(rel: string): string; writeJson(rel: string, value: unknown): Promise<void> }
      const stream = c.stream as { emit(event: string, data?: unknown): void }
      const storageDir = storage.dir
      const stateFile = storage.resolve('local-speech.json')
      const controllers = new Map<string, AbortController>()
      /** 同一模型的下载任务链：取消后立即重下时等旧任务清理完再开始，避免文件系统竞态 */
      const downloadTasks = new Map<string, Promise<void>>()
      const downloadProgress = new Map<string, Progress>()
      let speechDispose: (() => void) | undefined
      let child: ChildProcess | undefined
      let workerPath: string | undefined
      let workerModelId: string | undefined
      let idleTimer: NodeJS.Timeout | undefined
      let nextRequestId = 0
      let nextSessionId = 0
      let openingSessions = 0
      let workerReady: Promise<void> | undefined
      const activeSessions = new Set<number>()
      let queue: Promise<unknown> = Promise.resolve()
      const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: NodeJS.Timeout }>()

      const readState = (): ModelState => {
        let raw: Record<string, unknown> = {}
        try { raw = JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown> } catch {}
        return {
          selectedId: validModel(raw.selectedId)?.id,
          downloadSource: validDownloadSource(raw.downloadSource)
        }
      }
      // 状态文件是整份读改写：下载完成回写与设置 / 选模型 / 删模型并发时串行执行，避免互相覆盖。
      let stateWrite: Promise<void> = Promise.resolve()
      const updateState = (mutate: (state: ModelState) => ModelState): Promise<void> => {
        const run = stateWrite.then(async () => {
          await storage.writeJson('local-speech.json', mutate(readState()))
        })
        stateWrite = run.catch(() => undefined)
        return run
      }
      const effectiveSource = (state = readState()): string =>
        validDownloadSource(state.downloadSource) ?? DEFAULT_DOWNLOAD_SOURCE
      const installed = (model: LocalSpeechModel): boolean => {
        const target = modelTarget(storageDir, model)
        try {
          return modelFiles(model).every((file) => {
            const info = statSync(model.engine === 'sherpa-onnx' ? join(target, file.path) : target)
            return info.isFile() && info.size === file.bytes
          })
        } catch { return false }
      }
      const effectiveModel = (): LocalSpeechModel | undefined => validModel(readState().selectedId)
      const emit = (event: string, data: unknown): void => {
        try { stream.emit(event, data) } catch {}
      }
      const stopWorker = (): void => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = undefined
        child?.kill()
        child = undefined
        workerPath = undefined
        workerModelId = undefined
        workerReady = undefined
        activeSessions.clear()
        for (const entry of pending.values()) {
          clearTimeout(entry.timer)
          entry.reject(new Error('本地推理进程已结束'))
        }
        pending.clear()
      }
      // 排队时绑定进程，不能让旧会话的迟到请求落到重启后的新 worker。
      const request = (message: Record<string, unknown>, worker = child): Promise<any> => {
        const run = queue.then(() => new Promise<any>((resolve, reject) => {
          if (!worker?.connected || child !== worker) return reject(new Error('本地推理进程不可用'))
          const id = ++nextRequestId
          const timer = setTimeout(() => {
            pending.delete(id)
            stopWorker()
            reject(new Error('本地推理超时，已重启隔离进程'))
          }, 180_000)
          pending.set(id, { resolve, reject, timer })
          try {
            worker.send({ ...message, id }, (error) => {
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
      const ensureWorker = async (model: LocalSpeechModel, target: string): Promise<ChildProcess> => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = undefined
        if (!child?.connected || workerPath !== target || workerModelId !== model.id) {
          stopWorker()
          const env: Record<string, string | undefined> = {
            ...process.env,
            ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {})
          }
          if (model.engine === 'sherpa-onnx') {
            const libraryDir = nativeLibraryDir()
            if (libraryDir) {
              const key = process.platform === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH'
              env[key] = [libraryDir, env[key]].filter(Boolean).join(':')
            }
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
            if (child !== spawned || !message || typeof message.id !== 'number') return
            const entry = pending.get(message.id)
            if (!entry) return
            pending.delete(message.id)
            clearTimeout(entry.timer)
            message.ok ? entry.resolve(message.result) : entry.reject(new Error(String(message.error ?? '本地推理失败')))
          })
          spawned.on('exit', () => { if (child === spawned) stopWorker() })
          spawned.on('error', () => { if (child === spawned) stopWorker() })
          workerPath = target
          workerModelId = model.id
          const load = model.engine === 'sherpa-onnx'
            ? {
                kind: 'load',
                engine: model.engine,
                dir: target,
                modelKind: model.kind,
                modelFile: model.modelFile,
                encoderFile: model.encoderFile,
                decoderFile: model.decoderFile,
                joinerFile: model.joinerFile,
                tokensFile: model.tokensFile,
                threads: workerThreads()
              }
            : { kind: 'load', engine: model.engine, path: target }
          // 相同模型的并发 open 必须等待同一次加载真正完成。
          workerReady = request(load, spawned).then(() => undefined)
        }
        const worker = child!
        try {
          await workerReady
          if (child !== worker || !worker.connected) throw new Error('本地推理进程不可用')
          return worker
        } catch (error) {
          if (child === worker) stopWorker()
          throw error
        }
      }
      const scheduleIdleUnload = (): void => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = undefined
        if (!child || openingSessions > 0 || activeSessions.size > 0) return
        idleTimer = setTimeout(() => {
          idleTimer = undefined
          stopWorker()
        }, MODEL_IDLE_UNLOAD_MS)
        idleTimer.unref?.()
      }
      const selected = effectiveModel()
      const supported = nativeSupported()
      speechDispose = speech.register({
        id: 'local',
        name: tr('本地语音模型'),
        description: tr('在本机运行，不将音频发送到云端'),
        capabilities: { streaming: selected?.streaming ?? false, languages: selected?.languages ?? 'auto', maxDurationSec: MAX_DURATION_SEC, hints: false },
        configured: supported && !!selected && installed(selected),
        missingReason: !supported
          ? unsupportedMessage(tr)
          : selected ? tr('请在「设置 → 插件 → 本地语音识别」下载 {name}', { name: selected.name }) : tr('请先下载并选择本地模型'),
        test: async () => {
          if (!nativeSupported()) throw new Error(unsupportedMessage(tr))
          const current = effectiveModel()
          if (!current || !installed(current)) throw new Error(tr('请先下载并选择本地模型'))
          try {
            await ensureWorker(current, modelTarget(storageDir, current))
            return tr('模型已加载：{name}', { name: current.name })
          } finally { scheduleIdleUnload() }
        },
        open: async (options: { language?: string }, host: { signal: AbortSignal; log(level: string, message: string): void }) => {
          if (!nativeSupported()) throw new Error(unsupportedMessage(tr))
          const current = effectiveModel()
          if (!current || !installed(current)) throw new Error(tr('请先下载并选择本地模型'))
          host.signal.throwIfAborted()
          const sessionId = ++nextSessionId
          openingSessions++
          let worker: ChildProcess | undefined
          let closed = false
          let cleanup: Promise<void> | undefined
          const release = (): void => {
            host.signal.removeEventListener('abort', abort)
            activeSessions.delete(sessionId)
            scheduleIdleUnload()
          }
          // abort 与 cancel 通常会先后到达；只清理一次，而且只操作所属进程 / 会话。
          const cancel = (): Promise<void> => {
            if (cleanup) return cleanup
            if (closed) return Promise.resolve()
            closed = true
            cleanup = (async () => {
              try {
                if (worker && child === worker) await request({ kind: 'reset', sessionId }, worker)
              } catch {
                if (child === worker) stopWorker()
              } finally { release() }
            })()
            return cleanup
          }
          const abort = (): void => { void cancel() }
          try {
            worker = await ensureWorker(current, modelTarget(storageDir, current))
            host.signal.throwIfAborted()
            activeSessions.add(sessionId)
            const started = await request({ kind: 'begin', sessionId, language: options.language }, worker)
            host.signal.addEventListener('abort', abort, { once: true })
            // 加载 / begin 期间已经取消时，不能留下一条没有宿主管理的原生流。
            host.signal.throwIfAborted()
            return {
              streaming: started.streaming === true,
              async feed(pcm: Float32Array) {
                if (closed) return null
                const result = await request({ kind: 'feed', sessionId, pcm }, worker)
                return result.preview ?? null
              },
              async finish() {
                if (closed) return ''
                closed = true
                host.signal.removeEventListener('abort', abort)
                try { return String((await request({ kind: 'finish', sessionId }, worker)).text ?? '') }
                finally { release() }
              },
              cancel
            }
          } catch (error) {
            await cancel()
            throw error
          } finally {
            openingSessions--
            scheduleIdleUnload()
          }
        }
      })

      c.rpc.handle('models.list', async () => {
        const state = readState()
        const current = validModel(state.selectedId)
        return {
          selectedId: current?.id ?? '',
          downloadSource: effectiveSource(state),
          models: MODELS.map((model) => ({ ...model, description: tr(model.description), installed: installed(model), download: downloadProgress.get(model.id) ?? null }))
        }
      })
      c.rpc.handle('settings.save', async (payload: any) => {
        const source = validDownloadSource(payload?.downloadSource)
        if (!source) throw new Error(tr('未知的模型下载源'))
        await updateState((state) => ({ ...state, downloadSource: source }))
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
          .then(() => downloadModel(model, effectiveSource(), modelTarget(storageDir, model), controller.signal, (progress) => {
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
            speech.refresh()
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
        speech.refresh()
        emit('models-changed', { modelId: model.id })
        return { ok: true }
      })
      c.rpc.handle('models.remove', async (payload: any) => {
        const model = validModel(payload?.modelId)
        if (!model) throw new Error(tr('未知的本地模型'))
        controllers.get(model.id)?.abort()
        const target = modelTarget(storageDir, model)
        if (workerPath === target || workerModelId === model.id) stopWorker()
        if (model.engine === 'sherpa-onnx') await rm(target, { recursive: true, force: true })
        else await unlink(target).catch(() => undefined)
        await updateState((state) => (state.selectedId === model.id ? { ...state, selectedId: '' } : state))
        speech.refresh()
        emit('models-changed', { modelId: model.id })
        return { ok: true }
      })
      return () => {
        for (const controller of controllers.values()) controller.abort()
        stopWorker()
        speechDispose?.()
      }
    })
  }
}

/** 纯函数暴露给测试：下载源只替换主机名，仓库路径与固定 revision 不变 */
export const __internals = { downloadUrl }
