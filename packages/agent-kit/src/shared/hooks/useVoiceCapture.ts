/**
 * 语音输入的**引擎选择层**：本机转写（服务端模型）还是浏览器自带识别。
 *
 * 为什么需要一个门面而不是让调用方自己挑：
 * - 桌面端不能用浏览器识别（Electron 里没有那套云服务，见 `useVoiceInput` 的看门狗注释），
 *   但「后端跑在本机」这件事只有宿主知道；
 * - 用户可能显式指定「用浏览器识别」（设置页），那就别再抢；反过来也一样；
 * - 两种引擎对外形状完全一致（`supported / listening / interim / start / stop`），
 *   调用方（Composer）只关心「有没有麦克风、点下去会不会出字」。
 *
 * 选择规则（`auto`）：
 * - 宿主声明 `localServer`（后端就在这台机器上）→ **优先本机**：那条路在 Electron 里
 *   才是唯一能工作的；
 * - 否则（web 连远端服务端 / 手机浏览器）→ 浏览器识别优先：音频不出本机、延迟最低；
 * - 本机后端在跑但平台不支持语音（缺推理库）→ 直接判定「没有语音入口」，
 *   不给一颗点下去必然失败的麦克风。
 */
import type { AgentCapabilities } from '@fizz/agent-client/host'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { useLocalVoiceInput } from '@fizz/agent-kit/shared/hooks/useLocalVoiceInput'
import { usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { useVoiceInput } from '@fizz/agent-kit/shared/hooks/useVoiceInput'
import { resolveEngine, type VoiceEngine } from '@fizz/agent-kit/shared/lib/voice-engine'

export type { VoiceEngine } from '@fizz/agent-kit/shared/lib/voice-engine'
export { resolveEngine } from '@fizz/agent-kit/shared/lib/voice-engine'

export interface UseVoiceCaptureOptions {
  /** 最终文本（一段话的结束点触发一次） */
  onTranscript: (text: string) => void
  /** 浏览器识别的静音超时（毫秒，0 = 不自动停） */
  silenceTimeoutMs?: number
  /** 浏览器识别引擎没能接管麦克风（只在浏览器引擎下可能发生） */
  onUnavailable?: () => void
  /** 本机引擎的具体失败原因（模型没下载 / 麦克风没权限 / 服务端报错） */
  onError?: (message: string) => void
}

export interface UseVoiceCaptureResult {
  /** 这台宿主有没有可用的语音入口 */
  supported: boolean
  listening: boolean
  /** 未确认的中间结果（浏览器 = 临时识别；本机 = 模型的 tentative） */
  interim: string
  /** 返回 false = 没接管（本来就在听 / 不可用） */
  start: () => boolean
  stop: () => void
  /** 消息已提交：立即关麦并丢弃尚未返回的识别结果 */
  cancel: () => void
  /** 实际用的引擎（排障与界面提示用） */
  engine: VoiceEngine
}

/** 语言偏好：`auto` 落成 `undefined`（交给引擎自己判） */
function engineLanguage(pref: string): string | undefined {
  const value = pref.trim()
  return value === '' || value === 'auto' ? undefined : value
}

export function useVoiceCapture(options: UseVoiceCaptureOptions): UseVoiceCaptureResult {
  const backendPref = usePreference('fizz.web.voiceBackend', 'auto')
  const languagePref = usePreference('fizz.web.voiceLanguage', 'auto')
  const hostCapabilities = getAgentHostOrNull()?.capabilities
  const localServer = hostCapabilities?.localServer ?? false
  const language = engineLanguage(languagePref)

  /*
   * 两个 hook **都被调用**（React 不许条件调用），但各自有开关：
   * `useVoiceInput` 只在真正开始收音时才碰浏览器 API，构造器那点开销可以忽略；
   * 本机那个用 `enabled` 明确关掉，避免在「只用浏览器识别」的宿主上也去拉状态。
   */
  const local = useLocalVoiceInput({
    onTranscript: options.onTranscript,
    ...(options.onError ? { onError: options.onError } : {}),
    ...(options.silenceTimeoutMs === undefined ? {} : { silenceTimeoutMs: options.silenceTimeoutMs }),
    ...(language ? { language } : {}),
    enabled: backendPref !== 'browser'
  })
  const browser = useVoiceInput({
    onTranscript: options.onTranscript,
    ...(options.silenceTimeoutMs === undefined ? {} : { silenceTimeoutMs: options.silenceTimeoutMs }),
    ...(options.onUnavailable ? { onUnavailable: options.onUnavailable } : {}),
    ...(language ? { lang: language } : {})
  })

  const engine = resolveEngine(backendPref, local.supported, browser.supported, localServer)
  if (engine === 'local') {
    return { ...local, engine }
  }
  if (engine === 'browser') {
    return {
      supported: true,
      listening: browser.listening,
      interim: browser.interim,
      start: browser.start,
      stop: browser.stop,
      cancel: browser.cancel,
      engine
    }
  }
  return {
    supported: false,
    listening: false,
    interim: '',
    start: () => false,
    stop: () => undefined,
    cancel: () => undefined,
    engine
  }
}

/** 宿主能力位里与语音相关的两个口径（给设置页显示用） */
export function voiceHostCapabilities(): Pick<AgentCapabilities, 'voice' | 'localServer'> {
  return getAgentHostOrNull()?.capabilities ?? { voice: false, localServer: false }
}
