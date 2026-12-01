/**
 * 本机语音转写服务：模型生命周期 + 一次转写的开 / 喂 / 收 + 空闲卸载 + 下载编排。
 *
 * ## 为什么在服务端
 *
 * 浏览器自带的 `SpeechRecognition` 在 Electron 里没有可用的识别服务（详见
 * `@fizz/contracts` 的 `speech.ts` 文件头）。所以音频在渲染端采集、**转写跑在具备模型与算力
 * 的那一端** —— 也就是用户当前连着的这个服务端进程。桌面端内嵌的 server 就是「本机」。
 *
 * ## 三层各自的职责（别互相顶替）
 *
 * 1. `model-store.ts`：文件（下载 / 校验 / 删除）；
 * 2. `native.ts` + `worker.ts`：模型加载与推理（独立进程，崩了不拖主进程）；
 * 3. 这里：**串行**（同一时刻只允许一次转写 / 一次加载）、空闲卸载、预ferences 读取、
 *    把错误翻译成用户能懂的话。
 *
 * 串行不是保守，是硬约束：原生库对同一个模型只有一个推理槽，并发调用会互相踩；
 * 而加载 / 卸载同时发生还会让 koffi 层直接崩。
 *
 * ## 空闲卸载
 *
 * 模型常驻要几百 MB（显存 / 内存）。每次转写结束按偏好排一个定时器（默认 15 分钟），
 * 到点还没有新转写就杀进程、把内存还回去。下次转写重新 spawn + 加载（几秒）。
 */
import {
  SPEECH_UNLOAD_MS,
  speechDownloadTaskId,
  type SpeechAcceleration,
  type SpeechDownloadProgress,
  type SpeechModelInfo,
  type SpeechModelsResult,
  type SpeechStartOptions,
  type SpeechStatus,
  type SpeechUnloadTimeout
} from '@fizz/contracts'
import { appLog } from '@fizz/workspace'
import { domain } from '@/lib/server/state'
import { startBackgroundTask } from '@/lib/server/background-tasks'
import {
  getSpeechModel,
  isSpeechPlatformSupported,
  speechPlatform,
  SILERO_VAD,
  SPEECH_MODELS,
  toModelInfo,
  type SpeechModelDefinition
} from './catalog'
import {
  downloadSpeechModel,
  installedSpeechModelPath,
  isSpeechModelInstalled,
  removeSpeechModel
} from './model-store'
import {
  resolveSpeechWorkerEntry,
  spawnSpeechWorker,
  type SpeechModelLoadInfo,
  type SpeechWorker
} from './native'

const LOG_SCOPE = 'speech'

/** 目录 / 偏好 / 状态里都认不出的模型 id */
export class SpeechModelNotFoundError extends Error {
  constructor(modelId: string) {
    super(`没有这个语音模型：${modelId}`)
    this.name = 'SpeechModelNotFoundError'
  }
}

/** 选中了但还没下载 */
export class SpeechModelMissingError extends Error {
  constructor(model: SpeechModelDefinition) {
    super(`语音模型「${model.name}」还没下载，请到「设置 → 语音」里先下载`)
    this.name = 'SpeechModelMissingError'
  }
}

/** 已经有一次转写在跑（同一时刻只允许一个：原生层单推理槽） */
export class SpeechBusyError extends Error {
  constructor() {
    super('上一次语音转写还没结束')
    this.name = 'SpeechBusyError'
  }
}

/** 这台机器跑不了（平台没有预编译库 / runner 没构建） */
export class SpeechUnsupportedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'SpeechUnsupportedError'
  }
}

/** 一次录音的会话句柄（WS 通道持有它） */
export interface SpeechTranscription {
  modelId: string
  backend: string
  streaming: boolean
  feed(pcm: Float32Array): Promise<{ committed: string; tentative: string } | null>
  finish(): Promise<string>
  /** 用户中途放弃：复位模型状态、释放占用（不返回文本） */
  cancel(): Promise<void>
}

interface LoadedModel {
  modelId: string
  info: SpeechModelLoadInfo
  worker: SpeechWorker
}

let loaded: LoadedModel | null = null
/** 加载 / 卸载 / 转写 共用的一把锁：一个 promise 链，谁先到谁先跑 */
let queue: Promise<unknown> = Promise.resolve()
let active: SpeechTranscription | null = null
let unloadTimer: NodeJS.Timeout | null = null
/** 下载中的进度（`status()` 里那个 `download` 字段的来源） */
const downloads = new Map<string, SpeechDownloadProgress>()
/** 每个模型 id 的下载中止器（同一模型只允许一个下载） */
const downloadControllers = new Map<string, AbortController>()

/** 把一段活串进队列（失败不会毒化后面的活儿） */
function serial<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

/** 读偏好（每次现读：设置页改完立刻生效，不要闭包缓存） */
function prefs() {
  return domain.getPrefs()
}

function accelerationPref(): SpeechAcceleration {
  return prefs()['fizz.agent.speechAcceleration'] === 'cpu' ? 'cpu' : 'auto'
}

function unloadTimeoutPref(): SpeechUnloadTimeout {
  const value = prefs()['fizz.agent.speechUnloadTimeout']
  return (['min_5', 'min_15', 'hour', 'never'] as const).includes(value as SpeechUnloadTimeout)
    ? (value as SpeechUnloadTimeout)
    : 'min_15'
}

function silenceFilterPref(): boolean {
  return prefs()['fizz.agent.speechSilenceFilter'] === '1'
}

/**
 * 当前选中的模型：偏好里那个 → 没选 / 选了个不存在的，回落到「第一个推荐的」。
 *
 * 刻意**不**回落到「第一个已安装的」：推荐项是产品决定，用户点一下下载就能开始用；
 * 而「随便挑一个装了的」会让「我刚下载的那个为什么没生效」变成谜。
 */
function selectedDefinition(): SpeechModelDefinition {
  const wanted = getSpeechModel(prefs()['fizz.agent.speechModel'])
  if (wanted) return wanted
  return SPEECH_MODELS.find((model) => model.recommended) ?? SPEECH_MODELS[0]!
}

/** 机器级可用性：平台白名单 + runner 产物在不在（后者能抓出打包漏产物） */
function unsupportedReason(): string | null {
  if (!isSpeechPlatformSupported()) {
    return `当前平台（${speechPlatform()}）没有可用的本地语音推理库`
  }
  if (!resolveSpeechWorkerEntry()) {
    return '缺少语音推理 runner（speech/worker.mjs），请重新构建 server / 桌面端'
  }
  return null
}

async function buildModelInfos(): Promise<SpeechModelInfo[]> {
  const selected = selectedDefinition().id
  return await Promise.all(
    SPEECH_MODELS.map(async (model) =>
      toModelInfo(model, {
        installed: await isSpeechModelInstalled(model),
        selected: model.id === selected,
        ...(downloads.has(model.id) ? { download: downloads.get(model.id)! } : {})
      })
    )
  )
}

/** 已加载模型的后端名（没加载 = null） */
function loadedBackend(): string | null {
  return loaded?.info.backend ?? null
}

/** 取消定时器（下次转写会重新排） */
function clearUnloadTimer(): void {
  if (unloadTimer) {
    clearTimeout(unloadTimer)
    unloadTimer = null
  }
}

/** 排队卸载：到点还没有新转写就把进程杀掉 */
function scheduleUnload(): void {
  clearUnloadTimer()
  const ms = SPEECH_UNLOAD_MS[unloadTimeoutPref()]
  if (ms <= 0) return
  unloadTimer = setTimeout(() => {
    unloadTimer = null
    void serial(async () => {
      if (active) return
      await unloadNow('空闲卸载')
    })
  }, ms)
  // 定时器不该把进程留住（服务端本来就常驻，这里只是别让它拖住测试 / 退出）
  unloadTimer.unref?.()
}

/** 立刻卸载模型（杀推理进程） */
async function unloadNow(reason: string): Promise<void> {
  if (!loaded) return
  const worker = loaded.worker
  loaded = null
  worker.kill()
  appLog.info(LOG_SCOPE, '语音模型已卸载', reason)
}

/**
 * 确保某个模型已加载（必要时 spawn + load）。
 *
 * `auto` 加载失败自动回落 CPU 一次，并**记在 `cpuFallback` 里**：这台机器的加速后端
 * 装不起来时，不要每次转写都先失败一遍（那会多花好几秒）。
 */
const cpuFallback = new Set<string>()

async function ensureLoaded(model: SpeechModelDefinition): Promise<LoadedModel> {
  if (loaded && loaded.modelId === model.id && loaded.worker.alive) return loaded
  if (loaded) await unloadNow('切换模型')

  const path = await installedSpeechModelPath(model)
  if (!path) throw new SpeechModelMissingError(model)
  const entry = resolveSpeechWorkerEntry()
  if (!entry) throw new SpeechUnsupportedError(unsupportedReason() ?? '语音推理 runner 缺失')

  const preferred: 'auto' | 'cpu' =
    accelerationPref() === 'cpu' || cpuFallback.has(model.id) ? 'cpu' : 'auto'
  const load = async (mode: 'auto' | 'cpu'): Promise<LoadedModel> => {
    const worker = spawnSpeechWorker(entry)
    try {
      const info = await worker.load(path, mode)
      return { modelId: model.id, info, worker }
    } catch (error) {
      worker.kill()
      throw error
    }
  }

  const started = Date.now()
  try {
    loaded = await load(preferred)
  } catch (error) {
    if (preferred !== 'auto') throw error
    appLog.warn(
      LOG_SCOPE,
      '加速后端加载失败，回落 CPU',
      error instanceof Error ? (error.stack ?? error.message) : String(error)
    )
    cpuFallback.add(model.id)
    loaded = await load('cpu')
  }
  appLog.info(
    LOG_SCOPE,
    '语音模型已加载',
    `${model.name} · ${loaded.info.backend} · ${Date.now() - started}ms`
  )
  return loaded
}

/**
 * 确保 Silero 模型就绪（静音过滤要它）。
 *
 * 1.2MB 的小文件，但仍然**下载失败就放弃过滤**而不是让整次转写失败：用户要的是
 * 「把话变成字」，静音过滤是锦上添花。
 */
async function ensureSilenceModel(): Promise<string | null> {
  const path = await installedSpeechModelPath(SILERO_VAD)
  if (path) return path
  try {
    appLog.info(LOG_SCOPE, '下载静音检测模型', SILERO_VAD.filename)
    const controller = new AbortController()
    await downloadSpeechModel(SILERO_VAD, { signal: controller.signal })
    return await installedSpeechModelPath(SILERO_VAD)
  } catch (error) {
    appLog.warn(
      LOG_SCOPE,
      '静音检测模型下载失败，本次不过滤静音',
      error instanceof Error ? error.message : String(error)
    )
    return null
  }
}

/** 状态（设置页 + 输入框判断能不能用） */
export async function speechStatus(): Promise<SpeechStatus> {
  const reason = unsupportedReason()
  const models = await buildModelInfos()
  const silenceInstalled = await isSpeechModelInstalled(SILERO_VAD)
  return {
    supported: reason === null,
    ...(reason ? { unsupportedReason: reason } : {}),
    platform: speechPlatform(),
    acceleration: accelerationPref(),
    unloadTimeout: unloadTimeoutPref(),
    selectedModelId: selectedDefinition().id,
    loadedModelId: loaded?.modelId ?? null,
    loadedBackend: loadedBackend(),
    silenceModelInstalled: silenceInstalled,
    models
  }
}

/** 模型清单（与 status 里同一份） */
export async function speechModels(): Promise<SpeechModelsResult> {
  return { models: await buildModelInfos() }
}

/**
 * 开始一次转写。
 *
 * 调用方（WS 通道）拿到句柄后：`feed` 若干次 → `finish` 拿最终文本；中途放弃调 `cancel`。
 * 同一时刻只允许一个会话（`SpeechBusyError`）。
 */
export async function openTranscription(options: SpeechStartOptions): Promise<SpeechTranscription> {
  const reason = unsupportedReason()
  if (reason) throw new SpeechUnsupportedError(reason)
  if (active) throw new SpeechBusyError()

  const model = selectedDefinition()
  const filterSilence = options.filterSilence ?? silenceFilterPref()

  return await serial(async () => {
    if (active) throw new SpeechBusyError()
    clearUnloadTimer()
    const current = await ensureLoaded(model)
    const vadPath = filterSilence ? await ensureSilenceModel() : null
    const { streaming } = await current.worker.begin({
      streaming: true,
      filterSilence: filterSilence && vadPath !== null,
      ...(options.language ? { language: options.language } : {}),
      ...(options.hints && options.hints.length > 0 ? { hints: options.hints } : {}),
      ...(vadPath ? { vadPath } : {})
    })

    let finished = false
    const session: SpeechTranscription = {
      modelId: model.id,
      backend: current.info.backend,
      streaming,
      async feed(pcm) {
        if (finished) return null
        return await current.worker.feed(pcm)
      },
      async finish() {
        if (finished) return ''
        finished = true
        try {
          const text = await current.worker.finish()
          return text
        } finally {
          active = null
          scheduleUnload()
        }
      },
      async cancel() {
        if (finished) return
        finished = true
        active = null
        try {
          await current.worker.reset()
        } catch {
          // 复位失败说明进程可能已经不对劲了：直接卸掉，下次重新加载
          await serial(async () => {
            if (loaded?.worker === current.worker) await unloadNow('复位失败')
          })
        } finally {
          scheduleUnload()
        }
      }
    }
    active = session
    return session
  })
}

/**
 * 启动模型下载（登记成后台任务，立刻返回状态）。
 *
 * 进度从 `speechStatus()` 的 `download` 字段读；取消走 `/api/background-tasks/:id/cancel`
 * （后台任务会 abort 这里的 signal，`model-store` 顺手删掉 `.part`）。
 */
export async function downloadModel(modelId: string): Promise<SpeechModelsResult> {
  const model = getSpeechModel(modelId)
  if (!model) throw new SpeechModelNotFoundError(modelId)
  const reason = unsupportedReason()
  if (reason) throw new SpeechUnsupportedError(reason)
  if (!downloads.has(modelId) && !(await isSpeechModelInstalled(model))) {
    const controller = new AbortController()
    downloadControllers.set(modelId, controller)
    downloads.set(modelId, { receivedBytes: 0, totalBytes: model.size, percent: 0 })
    const megabytes = Math.round(model.size / (1024 * 1024))
    startBackgroundTask({
      id: speechDownloadTaskId(modelId),
      kind: 'speech-model-download',
      title: `下载语音模型 ${model.name}`,
      detail: `${model.filename} · ${megabytes} MB`,
      run: async (signal, log) => {
        log(`开始下载 ${model.filename}（${megabytes} MB）`)
        try {
          await downloadSpeechModel(model, {
            signal: AbortSignal.any([signal, controller.signal]),
            onProgress: (progress) => {
              downloads.set(modelId, progress)
              log(`下载中 ${progress.percent}%（${Math.round(progress.receivedBytes / (1024 * 1024))} MB）`)
            }
          })
          // 第一个装好的模型自动成为选中项（不覆盖用户已经选好的）
          if (!getSpeechModel(prefs()['fizz.agent.speechModel'])) {
            domain.savePrefs({ 'fizz.agent.speechModel': modelId })
          }
          log('校验通过，已安装')
        } finally {
          downloads.delete(modelId)
          downloadControllers.delete(modelId)
        }
      }
    })
  }
  return await speechModels()
}

/** 删除模型文件；删掉的正好是选中项时自动改选一个还装着的 */
export async function removeModel(modelId: string): Promise<SpeechModelsResult> {
  const model = getSpeechModel(modelId)
  if (!model) throw new SpeechModelNotFoundError(modelId)
  downloadControllers.get(modelId)?.abort()
  await serial(async () => {
    if (loaded?.modelId === modelId) await unloadNow('删除模型')
    await removeSpeechModel(model)
  })
  if (selectedDefinition().id === modelId) {
    const candidates = await Promise.all(
      SPEECH_MODELS.filter((candidate) => candidate.id !== modelId).map(async (candidate) => ({
        candidate,
        ready: await isSpeechModelInstalled(candidate)
      }))
    )
    const replacement = candidates.find((item) => item.ready)?.candidate
    domain.savePrefs({ 'fizz.agent.speechModel': replacement?.id ?? '' })
  }
  return await speechModels()
}

/** 某个模型文件的绝对路径（排障 / 测试用；未安装返回 null） */
export async function modelFilePath(modelId: string): Promise<string | null> {
  const model = getSpeechModel(modelId)
  return model ? await installedSpeechModelPath(model) : null
}
