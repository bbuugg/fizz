/**
 * 语音转写的跨端契约：音频格式常量、识别服务（provider）视图、WS 帧。
 *
 * ## 识别能力从哪来
 *
 * 语音输入不再内置任何本地模型，而是拆成两类**适配器**：
 * - **浏览器识别**（`browser`）：渲染端直接用 Web Speech API，音频不出本机；
 * - **服务端适配器**：由插件通过 `ctx.speech.register()` 注入（如腾讯云、OpenAI 兼容端点）。
 *   渲染端只负责采音频（16kHz 单声道 Float32），经 WS 发给服务端，由对应插件完成识别。
 *
 * 本文件只放**浏览器也能安全 import 的形状**（零 node 依赖）：常量、DTO、WS 帧、PCM 编解码。
 * 插件接口与具体厂商实现全在服务端 / 插件里。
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

/** 音频采样率（采集端统一重采样到这个值） */
export const SPEECH_SAMPLE_RATE = 16_000

/** 一段录音的全局上限（秒）：超过就截断并提示 —— 语音输入不该被当成录音笔 */
export const SPEECH_MAX_DURATION_SECONDS = 5 * 60

/** 一段录音的字节上限（Float32 = 4 字节/采样） */
export const SPEECH_MAX_BYTES = SPEECH_SAMPLE_RATE * 4 * SPEECH_MAX_DURATION_SECONDS

/**
 * 单个 WS 音频帧的字节上限（约 16 秒）。
 *
 * 防的是「客户端一次把整段塞进来」：单帧过大时服务端要一次性拷进内存，与流式语义也冲突。
 * 采集端按 ~20ms 一片发，远低于这个线。
 */
export const SPEECH_MAX_CHUNK_BYTES = SPEECH_SAMPLE_RATE * 4 * 16

/** 客户端内置的浏览器识别适配器 id（不走服务端 WS） */
export const SPEECH_BROWSER_PROVIDER_ID = 'browser'

/** 自动选择：有已配置的服务端 provider 就用它，否则用浏览器识别 */
export const SPEECH_AUTO_PROVIDER_ID = 'auto'

/** 显式关闭语音输入：客户端不显示麦克风入口（偏好里的「无」） */
export const SPEECH_NONE_PROVIDER_ID = 'none'

/** 插件注入的服务端 provider id 前缀：`plugin:<pluginId>:<插件内 id>` */
export const SPEECH_PROVIDER_PREFIX = 'plugin:'

/** 拼一个插件 provider 的完整 id（服务端注册表与插件内部共用同一规则） */
export function pluginSpeechProviderId(pluginId: string, localId: string): string {
  return `${SPEECH_PROVIDER_PREFIX}${pluginId}:${localId}`
}

/** 识别服务能力声明（设置页展示、客户端限长 / 选择依据） */
export interface SpeechProviderCapabilities {
  /** 是否支持边说边出中间结果（false = 只在结束后给最终文本） */
  streaming: boolean
  /** 支持的语言代码；`'auto'` = 由适配器自行判定 / 不限制 */
  languages: readonly string[] | 'auto'
  /** 单次转写音频时长上限（秒） */
  maxDurationSec: number
  /** 是否支持热词 / 提示词（`start` 帧的 `hints`） */
  hints: boolean
}

/**
 * 插件声明的设置项（与 `@fizz/plugin` 的 `PluginSettingView` 同形）。
 *
 * 之所以在这里再写一份而不是直接引 `@fizz/plugin`：contracts 要保持零运行时 / 零上层依赖，
 * 前端拿到的是**已经合并过当前值**的视图（密钥项只有 `hasValue`，明文绝不出网）。
 */
type SpeechSettingValue =
  | string
  | number
  | boolean
  | null
  | SpeechSettingValue[]
  | { [key: string]: SpeechSettingValue }

export interface SpeechProviderSetting {
  /** 设置项 id（同时是插件 config 里的键名） */
  id: string
  title: string
  description?: string
  type:
    | 'boolean'
    | 'string'
    | 'number'
    | 'select'
    | 'multiselect'
    | 'range'
    | 'color'
    | 'path'
    | 'datetime'
    | 'json'
    | 'keyvalue'
    | 'action'
  default?: SpeechSettingValue
  options?: { label: string; value: string }[]
  secret?: boolean
  placeholder?: string
  multiline?: boolean
  min?: number
  max?: number
  integer?: boolean
  step?: number
  pathKind?: 'file' | 'directory'
  action?: string
  actionLabel?: string
  dependsOn?: { id: string; equals?: SpeechSettingValue }
  /** 已保存的值（非密钥项） */
  value?: SpeechSettingValue
  /** 密钥项是否已设置（明文不下发） */
  hasValue?: boolean
}

/** 一个可用识别服务的视图（来自插件注册表） */
export interface SpeechProviderInfo {
  /** 完整 id：`plugin:<pluginId>:<插件内 id>` */
  id: string
  name: string
  description?: string
  /** 提供它的插件 id / 展示名（设置页据此保存插件设置项） */
  pluginId: string
  pluginName: string
  capabilities: SpeechProviderCapabilities
  /** 配置是否齐备（缺密钥等为 false，此时不能用于转写） */
  configured: boolean
  /** `configured=false` 时的人话原因 */
  missingReason?: string
  /** 插件声明的设置项 + 当前值（设置页直接渲染成表单） */
  settings: SpeechProviderSetting[]
}

/** `GET /api/speech/providers`：设置页与输入框判断「能用哪个识别服务」的全部依据 */
export interface SpeechProvidersResult {
  providers: SpeechProviderInfo[]
  /** 当前选择：`auto` / `browser` / 具体 provider id（可能指向已不可用的 provider） */
  activeId: string
  /** 扫描 / 挂载插件时的失败信息（不影响其它 provider） */
  errors: string[]
}

/** 一次转写的可选项（开始录音时下发） */
export interface SpeechStartOptions {
  /**
   * 用哪个服务端 provider（`plugin:<pluginId>:<id>`）。
   * 缺省 = 服务端按偏好 / 第一个已配置的 provider 选择。
   */
  providerId?: string
  /** 语言：`auto` / `zh` / `en` …（适配器自己映射；不支持的会回落默认引擎） */
  language?: string
  /** 自定义词表（识别提示）：适配器支持 `hints` 时生效 */
  hints?: readonly string[]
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
  /** 识别会话就绪，可以开始喂音频（`streaming` = 会出中间结果） */
  | { type: 'ready'; providerId: string; streaming: boolean; maxDurationSec: number }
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

/** 拼一个语音 provider 的 REST 路径（id 形如 `plugin:<pluginId>:<id>`，必须整段编码）。 */
/**
 * 拼一个语音 provider 的 REST 路径（id 形如 `plugin:<pluginId>:<id>`，必须整段编码）。
 *
 * 调用点共用这一份（web 端 api / 设置页 / 服务端路由），免得哪一处忘了 encode
 * 就把 id 里的 `:` 拆成多段路径。
 *
 * @param suffix 追加的子路径（`'test'` → `…/providers/<id>/test`）
 */
export function speechProviderPath(id: string, suffix?: string): string {
  const base = `/api/speech/providers/${encodeURIComponent(id)}`;
  return suffix ? `${base}/${suffix}` : base;
}
