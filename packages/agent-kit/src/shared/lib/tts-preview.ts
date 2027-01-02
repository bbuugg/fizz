/** 插件 TTS 试听：把 provider 的设置项转换成 `synthesize` 覆盖参数（优先当前值，缺省回落默认）。 */
import type { TtsProviderSetting, TtsSynthesizeInput } from '@fizz/plugin/tts'

type PreviewOptions = Omit<TtsSynthesizeInput, 'text' | 'providerId'>

function resolvedValue(item: TtsProviderSetting | undefined): unknown {
  if (!item || item.secret) return undefined
  return item.value !== undefined ? item.value : item.default
}

function textParam(settings: readonly TtsProviderSetting[], id: string): string | undefined {
  const raw = resolvedValue(settings.find(item => item.id === id))
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  return value || undefined
}

function numberParam(settings: readonly TtsProviderSetting[], id: string): number | undefined {
  const raw = resolvedValue(settings.find(item => item.id === id))
  if (raw === '' || raw === null || raw === undefined) return undefined
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
  return Number.isFinite(value) ? value : undefined
}

/** 只提取通用覆盖参数；插件不认识的字段由插件自行忽略。 */
export function ttsPreviewPluginOptions(settings: readonly TtsProviderSetting[]): PreviewOptions {
  const voice = textParam(settings, 'voice')
  const language = textParam(settings, 'language')
  const format = textParam(settings, 'format')
  const rate = numberParam(settings, 'rate')
  const pitch = numberParam(settings, 'pitch')
  const volume = numberParam(settings, 'volume')
  return {
    ...(voice ? { voice } : {}),
    ...(language ? { language } : {}),
    ...(format ? { format } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(pitch !== undefined ? { pitch } : {}),
    ...(volume !== undefined ? { volume } : {})
  }
}
