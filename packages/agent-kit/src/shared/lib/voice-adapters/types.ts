/**
 * 语音输入适配器的公共契约。
 *
 * 语音输入被拆成「客户端适配器层」：
 * - **浏览器识别**（`browser`）：直接用 Web Speech API，音频不出本机；
 * - **服务端适配器**（`server`）：渲染端采 16kHz PCM 经 WS 发给服务端，由插件注入的
 *   厂商 provider 完成识别（见 `@fizz/contracts` 的 `speech.ts`）。
 *
 * 适配器只负责「开一次收音会话 → 回调中间结果 / 最终文本 / 错误」；React 状态
 * （`listening` / `interim`）由 `useVoiceCapture` 统一维护，调用方（Composer）只认
 * 一套对外形状。
 */

/** 开始一次收音的参数（来自设置页偏好与所选 provider 的能力） */
export interface VoiceStartOptions {
  /** 识别语言：`zh` / `en` …（已去掉 `auto`） */
  language?: string
  /** 自定义词表 / 识别提示（适配器支持时生效） */
  hints?: readonly string[]
  /** 连续静音多少毫秒后自动停止；0 = 不自动停 */
  silenceTimeoutMs?: number
  /** 输入设备 id（空 = 系统默认）；仅服务端适配器使用 */
  microphoneId?: string
  /** 单次录音时长上限（秒）；服务端适配器用（到点自动收尾） */
  maxDurationSec?: number
  /** 服务端 provider 的完整 id（`plugin:<pluginId>:<id>`）；仅服务端适配器使用 */
  providerId?: string
}

/** 会话回调 */
export interface VoiceSessionCallbacks {
  /** 真正开始采集 / 停止采集。停止后仍可回传最终结果，直到 onEnd。 */
  onListening?(): void
  onProcessing?(): void
  onSpeech?(): void
  /** 未确认的中间结果（清空时传空串） */
  onInterim(text: string): void
  /** 最终文本（一段话结束点触发一次） */
  onTranscript(text: string): void
  /** 失败原因（麦克风权限 / 服务端报错 / 网络断开） */
  onError(message: string): void
  /** 引擎没接管麦克风（只在浏览器识别看门狗触发时发生） */
  onUnavailable?(): void
  /** 会话自己结束（静音超时 / 出错 / 收到 final / 被取消）时通知，保证只调一次 */
  onEnd(): void
}

/** 一次收音会话的句柄 */
export interface VoiceSession {
  /** 正常停止：服务端适配器会等 `final` 再收尾；浏览器适配器立刻收尾 */
  stop(): void
  /** 立即终止并丢弃迟到结果（消息提交 / 切换会话时用） */
  cancel(): void
}

/** 一个语音输入适配器 */
export interface VoiceAdapter {
  /** 适配器 id：`browser` 或服务端 provider 的完整 id */
  readonly id: string
  /** 当前环境能不能用（浏览器适配器看 SpeechRecognition 构造器；服务端适配器看连接） */
  isSupported(): boolean
  /** 开一次收音会话；返回 null = 没能开始（调用方保持未在听） */
  start(options: VoiceStartOptions, callbacks: VoiceSessionCallbacks): VoiceSession | null
}
