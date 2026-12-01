/**
 * 语音转写的跨端契约：音频格式常量、模型清单、状态、WS 帧。
 *
 * ## 为什么语音不走「浏览器识别」，而要多一条本机链路
 *
 * 浏览器自带的 `SpeechRecognition` 依赖宿主环境的云识别服务：Chrome / Edge 有，
 * **Electron 里没有** —— 构造器在、`start()` 不报错，但引擎永远不接管麦克风。
 * 所以桌面端必须有一条自己的路：渲染端只负责采音频（16kHz 单声道 Float32），
 * 转写跑在**服务端进程**（`apps/server` 的 speech 服务，本地 GGUF 模型 + 子进程推理）。
 *
 * 本文件只放**浏览器也能安全 import 的形状**（零 node 依赖）：
 * 常量、DTO、WS 帧、PCM 编解码。模型的下载 / 校验 / 推理全在服务端。
 */

/**
 * 语音转写 WS 通道：`/api/speech/stream`。
 *
 * 为什么是 WS 而不是 `POST /api/speech/transcribe`：
 * - 音频是**二进制 PCM**（5 分钟 16k 单声道 Float32 ≈ 19MB），base64 进 JSON 会再涨 1/3，
 *   而 desktop 的 IPC 桥 body 只吃字符串 —— 二进制帧是唯一不绕路的通道；
 * - 边说边出字（committed / tentative）需要服务端**分片推送**，一锤子的 POST 做不到。
 *
 * `?token=` 同为查询参数（浏览器 `WebSocket` 带不了自定义请求头，与终端通道一致）。
 */
export const SPEECH_WS_PATH = '/api/speech/stream'

/** 音频采样率（模型原生 16kHz，采集端必须重采样到这个值） */
export const SPEECH_SAMPLE_RATE = 16_000

/** 一段录音的上限（秒）：超过就截断并提示 —— 语音输入不该被当成录音笔 */
export const SPEECH_MAX_DURATION_SECONDS = 5 * 60

/** 一段录音的字节上限（Float32 = 4 字节/采样） */
export const SPEECH_MAX_BYTES = SPEECH_SAMPLE_RATE * 4 * SPEECH_MAX_DURATION_SECONDS

/**
 * 单个 WS 音频帧的字节上限（约 16 秒）。
 *
 * 防的是「客户端一次把整段塞进来」：单帧过大时服务端要一次性拷进内存并整段推理，
 * 与流式的语义也冲突。采集端按 ~100ms 一片发，远低于这个线。
 */
export const SPEECH_MAX_CHUNK_BYTES = SPEECH_SAMPLE_RATE * 4 * 16

/** 推理设备档位：`auto` = 有加速后端就用，失败回落 CPU */
export type SpeechAcceleration = 'auto' | 'cpu'

/** 模型空闲多久卸载（分钟粒度）。`never` = 一直驻留（常驻占几百 MB 内存） */
export type SpeechUnloadTimeout = 'min_5' | 'min_15' | 'hour' | 'never'

export const SPEECH_UNLOAD_TIMEOUTS: readonly SpeechUnloadTimeout[] = [
  'min_5',
  'min_15',
  'hour',
  'never'
]

/** 各档位的毫秒数（`never` 不参与定时，用 0 表示） */
export const SPEECH_UNLOAD_MS: Record<SpeechUnloadTimeout, number> = {
  min_5: 5 * 60_000,
  min_15: 15 * 60_000,
  hour: 60 * 60_000,
  never: 0
}

/** 模型下载进度（设置页那颗进度条读它） */
export interface SpeechDownloadProgress {
  receivedBytes: number
  totalBytes: number
  /** 0..100，未知总长时是 0 */
  percent: number
}

/** 清单里的一个模型（目录定义 + 这台机器上的安装状态） */
export interface SpeechModelInfo {
  id: string
  name: string
  description: string
  filename: string
  sizeBytes: number
  sha256: string
  license: string
  /** ISO 639-1 语言代码（`auto` 检测不支持时按第一个算） */
  languages: readonly string[]
  /** 支持流式（边说边出 committed / tentative） */
  streaming: boolean
  /** 支持翻译成英文 */
  translation: boolean
  recommended: boolean
  /** 文件已在数据目录里且大小对得上 */
  installed: boolean
  /** 当前选中的是它 */
  selected: boolean
  /** 正在下载时的进度（不在下载就没有这个字段） */
  download?: SpeechDownloadProgress
}

/** `GET /api/speech/status`：设置页与输入框判断「能不能用本机语音」的全部依据 */
export interface SpeechStatus {
  /** 这台机器的平台 / 架构有没有预编译推理库（没有就整条链路不可用） */
  supported: boolean
  /** 不支持时的一句人话原因 */
  unsupportedReason?: string
  /** `${platform}-${arch}`，只用来展示与排障 */
  platform: string
  acceleration: SpeechAcceleration
  unloadTimeout: SpeechUnloadTimeout
  /** 选中的模型 id（可能是未安装的那一个） */
  selectedModelId: string | null
  /** 本进程里已经加载好的模型 id；null = 没加载 */
  loadedModelId: string | null
  /** 已加载模型实际跑在哪个后端（`cpu` / `vulkan` / `metal` …） */
  loadedBackend: string | null
  /** Silero 语音活动检测模型（静音过滤 / 长音频切分用）是否已就绪 */
  silenceModelInstalled: boolean
  models: SpeechModelInfo[]
}

/** `GET /api/speech/models` 的应答（与 status 里的 models 同一份形状） */
export interface SpeechModelsResult {
  models: SpeechModelInfo[]
}

/** 一次转写的可选项（开始录音时下发） */
export interface SpeechStartOptions {
  /**
   * 语言：`auto` / `zh` / `en` …。
   *
   * 模型只认自己支持的那批（见 `SpeechModelInfo.languages`）：不在名单里的语言
   * 会被服务端落成模型的主语言（`auto` = 不传，让模型自己判）。
   */
  language?: string
  /** 自定义词表（识别提示）：模型支持 `vocabulary` 时进解码提示，否则只做后处理纠错 */
  hints?: readonly string[]
  /** 静音过滤（需要 Silero 模型；关掉时整段原样送进模型） */
  filterSilence?: boolean
}

/**
 * 客户端 → 服务端。**首个文本帧必须是 `start`**，之后是裸二进制音频帧，
 * 收尾发 `stop`（服务端 finalize 后回 `final` 并关连接）。
 */
export type SpeechClientMessage =
  | ({ type: 'start' } & SpeechStartOptions)
  | { type: 'stop' }
  | { type: 'ping' }

/** 服务端 → 客户端 */
export type SpeechServerMessage =
  /** 模型就绪，可以开始喂音频（`streaming` = 会出中间结果） */
  | { type: 'ready'; modelId: string; backend: string; streaming: boolean }
  /** 中间结果：`committed` 是稳定前缀，`tentative` 是还在变的尾巴 */
  | { type: 'text'; revision: number; committed: string; tentative: string }
  /** 最终文本（收到它就可以关连接了） */
  | { type: 'final'; text: string }
  | { type: 'error'; message: string }
  | { type: 'pong' }

/**
 * 把 WS 收到的裸字节还原成 Float32 PCM。
 *
 * 必须**拷贝**一遍：二进制帧的底层 `ArrayBuffer` 起点 / 长度不一定按 4 字节对齐，
 * 直接 `new Float32Array(buffer)` 会抛 `RangeError`，而且原缓冲随时会被复用。
 */
export function decodeSpeechPcm(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength % 4 !== 0) {
    throw new Error('音频帧长度不是 4 的整数倍（不是 Float32 小端数据）')
  }
  const copy = Uint8Array.from(bytes)
  return new Float32Array(copy.buffer)
}

/** 把 Float32 PCM 编成可直接发的字节（采集端用；浏览器小端，与 Node 一致） */
export function encodeSpeechPcm(pcm: Float32Array): Uint8Array {
  return new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength).slice()
}
