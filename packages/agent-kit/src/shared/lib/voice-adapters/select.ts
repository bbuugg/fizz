/**
 * 语音输入适配器选择（纯函数，可在 node 环境直接单测）。
 *
 * 规则：
 * - `none`：用户显式关闭语音输入 → 不可用（输入框不显示麦克风入口）；
 * - `browser`：浏览器识别可用就用，不可用就是 `none`（**不偷偷换**别的）；
 * - `plugin:<pluginId>:<id>`：只认用户选的 provider；不存在 / 未配置就是 `none` 并说明原因；
 * - `auto`（默认）：有已配置的服务端 provider 就用它，否则用浏览器识别；
 *   两个都没有时给出可定位的失败原因。
 *
 * 抽成独立模块而不是塞在 `useVoiceCapture` 里，是为了能在 node 环境直接单测
 * （仓库没有 jsdom；hook 文件一 import 就会把 store / web-host 一起拖进来）。
 */
import {
  SPEECH_AUTO_PROVIDER_ID,
  SPEECH_BROWSER_PROVIDER_ID,
  SPEECH_NONE_PROVIDER_ID,
  type SpeechProviderInfo
} from '@fizz/contracts'

export type VoiceEngine = 'browser' | 'server' | 'none'

export type VoiceEngineNoneReason =
  | 'disabled'
  | 'browser-unavailable'
  | 'provider-not-configured'
  | 'provider-not-found'
  | 'no-provider'

export type VoiceEngineSelection =
  | { kind: 'browser'; adapterId: 'browser' }
  | { kind: 'server'; adapterId: string; provider: SpeechProviderInfo }
  | {
      kind: 'none'
      adapterId: 'none'
      reason: VoiceEngineNoneReason
      provider?: SpeechProviderInfo
    }

/** 一个 provider 能不能用于转写：存在且配置齐备 */
function isUsable(provider: SpeechProviderInfo | undefined): provider is SpeechProviderInfo {
  return Boolean(provider && provider.configured)
}

/**
 * 按偏好、provider 清单与宿主能力选适配器。
 *
 * @param pref `fizz.agent.speechProvider` 的值：`auto` / `none` / `browser` / `plugin:...`
 * @param providers 服务端 provider 清单（`GET /api/speech/providers` 的 `providers`）
 * @param browserSupported 当前环境有没有 Web Speech API
 * @param serverAvailable 能不能连到服务端拿到 provider 清单（没连上 = false）
 */
export function resolveVoiceEngine(
  pref: string,
  providers: readonly SpeechProviderInfo[],
  browserSupported: boolean,
  serverAvailable: boolean
): VoiceEngineSelection {
  const value = pref.trim() || SPEECH_AUTO_PROVIDER_ID

  if (value === SPEECH_NONE_PROVIDER_ID) {
    return { kind: 'none', adapterId: 'none', reason: 'disabled' }
  }

  if (value === SPEECH_BROWSER_PROVIDER_ID) {
    return browserSupported
      ? { kind: 'browser', adapterId: 'browser' }
      : { kind: 'none', adapterId: 'none', reason: 'browser-unavailable' }
  }

  if (value !== SPEECH_AUTO_PROVIDER_ID) {
    const found = providers.find((item) => item.id === value)
    if (!serverAvailable || !found) {
      return { kind: 'none', adapterId: 'none', reason: 'provider-not-found' }
    }
    if (!isUsable(found)) {
      return { kind: 'none', adapterId: 'none', reason: 'provider-not-configured', provider: found }
    }
    return { kind: 'server', adapterId: found.id, provider: found }
  }

  if (serverAvailable) {
    const ready = providers.find(isUsable)
    if (ready) return { kind: 'server', adapterId: ready.id, provider: ready }
  }
  if (browserSupported) return { kind: 'browser', adapterId: 'browser' }

  if (serverAvailable && providers.length > 0) {
    return {
      kind: 'none',
      adapterId: 'none',
      reason: 'provider-not-configured',
      provider: providers[0]!
    }
  }
  return { kind: 'none', adapterId: 'none', reason: 'no-provider' }
}

/** 选不出适配器时给用户看的话（错误提示 / 点麦克风时的 toast） */
export function voiceEngineNoneMessage(selection: Extract<VoiceEngineSelection, { kind: 'none' }>): string {
  switch (selection.reason) {
    case 'disabled':
      return '语音输入已关闭：可在「设置 → 语音」重新选择识别服务'
    case 'browser-unavailable':
      return '当前环境不支持浏览器语音识别：请到「设置 → 语音」启用并配置一个识别服务插件'
    case 'provider-not-configured': {
      const name = selection.provider?.name ?? '语音识别服务'
      const reason = selection.provider?.missingReason?.trim()
      return `语音识别服务「${name}」还不能用：${reason || '请到「设置 → 语音」补全配置'}`
    }
    case 'provider-not-found':
      return '所选语音识别服务已不可用（插件可能已被停用或卸载）：请到「设置 → 语音」重新选择'
    case 'no-provider':
    default:
      return '没有可用的语音识别服务：请到「设置 → 语音」启用并配置一个识别服务插件'
  }
}
