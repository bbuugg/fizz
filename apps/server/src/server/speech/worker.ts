/**
 * 语音推理 worker：**独立进程**里加载 GGUF 模型并转写。
 *
 * 为什么必须是独立进程（与 `packages/win-sandbox` 的 runner 同一条理由，但更硬）：
 * - 推理走 koffi 调原生库，原生层的崩溃 / 段错误**没法被 try/catch 接住**，
 *   跑在主进程里就是整个 server 一起死；
 * - 卸载 / 切模型要把几百 MB 驻留内存还回去，独立进程一 `exit` 就干净了；
 * - Electron 打包态下原生产物在 `app.asar.unpacked`，子进程以
 *   `ELECTRON_RUN_AS_NODE=1` 的**纯 node** 身份跑，不读 asar。
 *
 * 这个文件**不被主 bundle import**（它自己执行、自己监听 IPC）：构建脚本
 * `apps/server/scripts/build-speech.mjs` 把它单独打成 `speech/worker.mjs`，
 * 主进程侧由 `native.ts` 定位并 spawn。所以这里不能有任何对 server 其它模块的运行时依赖
 * （只允许 `./audio`，那是纯计算）。
 *
 * ## IPC 协议
 *
 * 父进程发 `{ id, kind, … }`，这里回 `{ id, ok: true, … }` 或 `{ id, ok: false, error }`。
 * 一条一条串行处理（`handle()` 内部 await），与父进程侧的串行队列一一对应 ——
 * 原生库对同一个模型不允许并发推理。
 *
 * `loading` 只在 `load` 时发生；`begin/feed/finish` 用同一个 `session`（非流式模型靠它
 * 在块之间保留上下文，切块的连贯性由它保证）。
 */
import { join } from 'node:path'
import { createSpeechAudio, type SpeechAudio } from './audio'

/** 父进程过来的请求（`pcm` 用 advanced 序列化直传 Float32Array，不转 base64） */
type WorkerRequest =
  | { id: number; kind: 'load'; path: string; acceleration: 'auto' | 'cpu' }
  | {
      id: number
      kind: 'begin'
      streaming: boolean
      language?: string
      hints?: readonly string[]
      filterSilence: boolean
      vadPath?: string
    }
  | { id: number; kind: 'feed'; pcm: Float32Array }
  | { id: number; kind: 'finish' }
  | { id: number; kind: 'reset' }
  /** 探测有哪些加速设备（设置页展示用；不加载模型） */
  | { id: number; kind: 'devices' }

type SpeechModule = typeof import('transcribe-cpp')
type TranscribeModel = import('transcribe-cpp').TranscribeModel
type Session = import('transcribe-cpp').Session
type Stream = import('transcribe-cpp').Stream
type VadSession = import('transcribe-cpp').VadSession
type TranscribeOptions = import('transcribe-cpp').TranscribeOptions

let speechModule: SpeechModule | null = null
let model: TranscribeModel | null = null
let session: Session | null = null
let stream: Stream | null = null
let vadModel: TranscribeModel | null = null
let vad: VadSession | null = null
let audio: SpeechAudio | null = null
let options: TranscribeOptions = {}
let streaming = false
let texts: string[] = []

/**
 * 懒加载原生绑定。
 *
 * Electron 打包态里 `artifactDir()` 给的是 asar 内路径 —— 那里面 dlopen 不了 `.dll`，
 * 必须换成 `app.asar.unpacked` 镜像（打包配置已把 `transcribe-cpp` 与
 * `@transcribe-cpp/*` 都解包出来）。定位失败就交给它自己的默认解析，不在这里硬失败。
 */
async function loadSpeechModule(): Promise<SpeechModule> {
  if (speechModule) return speechModule
  const speech = await import('transcribe-cpp')
  if (process.versions.electron && !process.env.TRANSCRIBE_LIBRARY) {
    try {
      const directory = speech.artifactDir()
      const unpacked = directory.replace(/\.asar([\\/])/g, '.asar.unpacked$1')
      if (unpacked !== directory) {
        const lib =
          process.platform === 'win32'
            ? 'transcribe.dll'
            : process.platform === 'darwin'
              ? 'libtranscribe.dylib'
              : 'libtranscribe.so'
        process.env.TRANSCRIBE_LIBRARY = join(unpacked, lib)
      }
    } catch {
      // 没有 artifactDir（源码构建 / 开发树）：保持默认解析
    }
  }
  speechModule = speech
  return speech
}

/**
 * 把界面上的语言偏好落成模型认的语言代码。
 *
 * 模型只认 `languages` 里那批：传了它不支持的语言，有的家族会直接报错，有的会静默
 * 乱译。所以不在名单里就当没选（`undefined` = 用模型默认 / 自动检测），
 * 别把 `zh-CN` 这种带区域的串原样塞下去。
 */
function pickLanguage(languages: readonly string[], wanted?: string): string | undefined {
  if (!wanted || wanted === 'auto') return undefined
  const base = wanted.split('-')[0]!.toLowerCase()
  return languages.includes(base) ? base : undefined
}

/** 释放一次转写的会话状态（模型保留，下一次 `begin` 复用） */
function resetSession(): void {
  try {
    stream?.reset()
  } catch {
    // 已经结束的流再 reset 会报错，忽略
  }
  stream = null
  session?.dispose()
  session = null
  vad?.dispose()
  vad = null
  audio = null
  texts = []
  streaming = false
}

async function load(request: Extract<WorkerRequest, { kind: 'load' }>): Promise<object> {
  resetSession()
  // 纯 CPU 时提前收窄后端注册：有些驱动初始化本身就会崩（与加速开关无关）
  if (request.acceleration === 'cpu') process.env.TRANSCRIBE_BACKENDS = 'cpu'
  const speech = await loadSpeechModule()
  model?.dispose()
  model = null
  const loaded = await speech.TranscribeModel.load(request.path, {
    backend: request.acceleration
  })
  model = loaded
  const capabilities = loaded.capabilities
  return {
    backend: loaded.backend,
    languages: capabilities.languages,
    supportsStreaming: capabilities.supportsStreaming,
    supportsLongForm: loaded.supports('long_form'),
    supportsTranslation: capabilities.supportsTranslate,
    supportsVocabulary: loaded.supports('vocabulary'),
    maxAudioMs: capabilities.maxAudioMs
  }
}

async function begin(request: Extract<WorkerRequest, { kind: 'begin' }>): Promise<object> {
  if (!model) throw new Error('模型还没加载')
  resetSession()
  const capabilities = model.capabilities
  streaming = request.streaming && capabilities.supportsStreaming
  const language = pickLanguage(capabilities.languages, request.language)
  const vocabulary =
    model.supports('vocabulary') && request.hints && request.hints.length > 0
      ? request.hints
      : undefined
  options = {
    timestamps: 'none',
    ...(language ? { language } : {}),
    ...(vocabulary ? { vocabulary: [...vocabulary] } : {})
  }
  session = model.createSession()
  if (streaming) stream = await session.stream({ ...options })
  audio = createSpeechAudio({
    filterSilence: request.filterSilence,
    streaming,
    longForm: model.supports('long_form'),
    maxAudioMs: capabilities.maxAudioMs
  })
  if (request.filterSilence && request.vadPath) {
    try {
      const speech = await loadSpeechModule()
      if (!vadModel) vadModel = await speech.TranscribeModel.load(request.vadPath, { backend: 'cpu' })
      const info = vadModel.vadInfo
      if (info.sampleRate !== 16_000 || info.frameSamples !== 512) {
        throw new Error(`不支持的 Silero 模型帧格式：${info.sampleRate}Hz / ${info.frameSamples}`)
      }
      vad = vadModel.createVadSession({ nThreads: 1 })
      await vad.streamReset()
    } catch (error) {
      // VAD 不可用不该让整次转写失败：关掉过滤继续走（静音会进模型，准确率略降）
      vad?.dispose()
      vad = null
      audio.disableFilter()
      console.warn('[speech-worker] Silero VAD 不可用，改为不过滤静音：', error)
    }
  }
  return { streaming }
}

/**
 * 喂音频并返回中间结果。
 *
 * `final` 时先让 VAD 冲掉尾部不足一帧的数据，再把剩下的音频全部交给模型；
 * 非流式模型的块是**串行**跑完的（同一个 session，上下文连续）。
 */
async function feed(
  pcm: Float32Array | null,
  final: boolean
): Promise<{ committed: string; tentative: string } | null> {
  if (!audio) throw new Error('还没有开始一次转写')
  if (pcm && pcm.length > 0) audio.append(pcm)
  if (vad) {
    try {
      if (pcm && pcm.length > 0) {
        const result = await vad.streamFeed(pcm)
        audio.score(result.firstFrame, result.probs)
      }
      if (final) {
        const result = await vad.streamFlush()
        audio.score(result.firstFrame, result.probs)
      }
    } catch (error) {
      vad?.dispose()
      vad = null
      audio.disableFilter()
      console.warn('[speech-worker] Silero VAD 中断，后续音频不过滤：', error)
    }
  }

  let preview: { committed: string; tentative: string } | null = null
  for (const chunk of audio.take(final)) {
    if (chunk.length === 0) continue
    if (stream) {
      const update = await stream.feed(chunk)
      if (update.committedChanged || update.tentativeChanged) {
        const text = stream.text
        preview = { committed: text.committed, tentative: text.tentative }
      }
    } else {
      const result = await session!.run(chunk, options)
      texts.push(result.text)
      preview = { committed: texts.join(' ').trim(), tentative: '' }
    }
  }
  return preview
}

async function finish(): Promise<object> {
  if (!audio) throw new Error('还没有开始一次转写')
  await feed(null, true)
  let text: string
  if (stream) {
    await stream.finalize()
    text = stream.text.full.trim()
  } else {
    text = texts.join(' ').trim()
  }
  resetSession()
  return { text }
}

async function devices(): Promise<object> {
  const speech = await loadSpeechModule()
  const list = await speech.getAvailableBackendsAsync()
  return {
    devices: list
      .filter((device) => device.deviceType === 'gpu' || device.deviceType === 'igpu')
      .map((device) => ({
        id: JSON.stringify([device.kind, device.deviceId ?? device.name]),
        name: device.description || device.name
      }))
  }
}

async function handle(request: WorkerRequest): Promise<object> {
  switch (request.kind) {
    case 'load':
      return await load(request)
    case 'begin':
      return await begin(request)
    case 'feed':
      return { preview: await feed(request.pcm, false) }
    case 'finish':
      return await finish()
    case 'reset':
      resetSession()
      return {}
    case 'devices':
      return await devices()
  }
}

function reply(message: object): void {
  process.send?.(message)
}

process.on('message', (request: WorkerRequest) => {
  void (async () => {
    try {
      const result = await handle(request)
      reply({ id: request.id, ok: true, ...result })
    } catch (error) {
      reply({
        id: request.id,
        ok: false,
        error: error instanceof Error ? (error.stack ?? error.message) : String(error)
      })
    }
  })()
})

/**
 * 父进程没了就自杀。
 *
 * 正常路径是父进程先 kill；这里兜的是「主进程被强杀 / 崩溃」——不自杀就会留下一个
 * 握着几百 MB 显存、再也无人管的僵尸进程。
 */
process.on('disconnect', () => {
  process.kill(process.pid, 'SIGKILL')
})
