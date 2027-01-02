/**
 * 语音合成的调度层：选 provider → 校验参数 → 调适配器合成 → 返回 base64 音频。
 *
 * 与 `speech/service.ts` 同一套契约：provider 解析（显式 id → 偏好 → 第一个已配置）、
 * 超时 / 取消、文本长度硬拦、插件失效时统一取消进行中的请求。
 */
import { TTS_AUTO_PROVIDER_ID, TTS_MAX_TEXT_CHARS, TTS_NONE_PROVIDER_ID, type TtsSynthesizeInput, type TtsSynthesizeResult } from '@fizz/plugin/tts'
import { ttsTimeoutSecFromPref } from '@fizz/workspace/prefs'
import type { TtsHostContext } from '@fizz/plugin'
import { appLog } from '@fizz/workspace'
import { domain } from '@/lib/server/state'
import { randomUUID } from 'node:crypto'
import { awaitTts, ttsDiagnostic } from './diagnostics'
import { registerActiveTtsRequest } from './active'
import { getRegisteredTtsProviders, type RegisteredTtsProvider } from './providers'

const LOG_SCOPE = 'tts'

export class TtsProviderNotFoundError extends Error {
  constructor(id: string) {
    super(`没有这个语音合成服务：${id}（对应插件可能已被停用或卸载）`)
    this.name = 'TtsProviderNotFoundError'
  }
}

export class TtsProviderNotConfiguredError extends Error {
  constructor(provider: RegisteredTtsProvider) {
    const reason = provider.registration.missingReason?.trim() || '配置不完整'
    super(`语音合成服务「${provider.registration.name}」还不能用：${reason}`)
    this.name = 'TtsProviderNotConfiguredError'
  }
}

export class TtsUnsupportedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'TtsUnsupportedError'
  }
}

export class TtsRequestFailedError extends Error {}

export class TtsInvalidInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TtsInvalidInputError'
  }
}

function createHostContext(controller: AbortController, privateText?: string): TtsHostContext {
  return {
    signal: controller.signal,
    log(level, raw) {
      const message = ttsDiagnostic(raw, privateText)
      if (level === 'error') appLog.error(LOG_SCOPE, message)
      else if (level === 'warn') appLog.warn(LOG_SCOPE, message)
      else appLog.info(LOG_SCOPE, message)
    }
  }
}

async function resolveProvider(explicitId?: string): Promise<RegisteredTtsProvider> {
  const providers = await getRegisteredTtsProviders()
  if (explicitId) {
    const found = providers.find((item) => item.id === explicitId)
    if (!found) throw new TtsProviderNotFoundError(explicitId)
    if (found.registration.configured === false) throw new TtsProviderNotConfiguredError(found)
    return found
  }
  const pref = domain.getPrefs()['fizz.agent.ttsProvider'] || TTS_AUTO_PROVIDER_ID
  if (pref === TTS_NONE_PROVIDER_ID) {
    throw new TtsUnsupportedError('语音输出已关闭：请到「设置 → 语音」启用一个合成服务')
  }
  if (pref !== TTS_AUTO_PROVIDER_ID) {
    const found = providers.find((item) => item.id === pref)
    if (found) {
      if (found.registration.configured === false) throw new TtsProviderNotConfiguredError(found)
      return found
    }
  }
  const ready = providers.find((item) => item.registration.configured !== false)
  if (ready) return ready
  if (providers.length) throw new TtsProviderNotConfiguredError(providers[0]!)
  throw new TtsUnsupportedError(
    '没有可用的语音合成服务：请到「设置 → 语音」启用并配置一个合成服务插件'
  )
}

function finiteInRange(value: unknown, min: number, max: number, label: string): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TtsInvalidInputError(`${label}必须是数字`)
  }
  if (value < min || value > max) {
    throw new TtsInvalidInputError(`${label}需在 ${min}–${max} 之间`)
  }
  return value
}

function formatFromMime(mime: string): string {
  const lower = mime.toLowerCase()
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3'
  if (lower.includes('wav')) return 'wav'
  if (lower.includes('ogg')) return 'ogg'
  if (lower.includes('webm')) return 'webm'
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a'
  if (lower.includes('aac')) return 'aac'
  return 'mp3'
}

/** 合成一段语音：`POST /api/tts/synthesize` 的实现 */
export async function synthesizeSpeech(input: TtsSynthesizeInput): Promise<TtsSynthesizeResult> {
  const text = typeof input?.text === 'string' ? input.text.trim() : ''
  if (!text) throw new TtsInvalidInputError('合成文本不能为空')
  const provider = await resolveProvider(input.providerId)
  const reg = provider.registration
  const maxTextChars =
    typeof reg.capabilities?.maxTextChars === 'number' &&
    Number.isFinite(reg.capabilities.maxTextChars) &&
    reg.capabilities.maxTextChars > 0
      ? Math.floor(reg.capabilities.maxTextChars)
      : TTS_MAX_TEXT_CHARS
  if (text.length > maxTextChars) {
    throw new TtsInvalidInputError(`文本超过「${reg.name}」的长度上限（${maxTextChars} 字符）`)
  }
  const rate = finiteInRange(input.rate, -100, 200, '语速')
  const pitch = finiteInRange(input.pitch, -100, 100, '音调')
  const volume = finiteInRange(input.volume, -100, 100, '音量')

  const requestId = randomUUID()
  const startedAt = Date.now()
  const context = `requestId=${requestId}; provider=${provider.id}; plugin=${provider.pluginId}; textChars=${text.length}`
  appLog.info(LOG_SCOPE, `开始语音合成：${reg.name}`, context)
  const controller = new AbortController()
  let finished = false
  let unregister = (): void => {}
  const cancel = async (reason?: string): Promise<void> => {
    if (finished) return
    finished = true
    unregister()
    try {
      controller.abort(new Error(reason ?? 'cancelled'))
    } catch {
      controller.abort()
    }
  }
  const timer = setTimeout(() => {
    void cancel('合成超时')
  }, ttsTimeoutSecFromPref(domain.getPrefs()['fizz.agent.ttsTimeout']) * 1000)
  timer.unref?.()
  unregister = registerActiveTtsRequest({ pluginId: provider.pluginId, cancel })

  try {
    const output = await awaitTts(() => reg.synthesize(
      {
        text,
        ...(typeof input.voice === 'string' && input.voice.trim()
          ? { voice: input.voice.trim() }
          : {}),
        ...(typeof input.language === 'string' && input.language.trim()
          ? { language: input.language.trim() }
          : {}),
        ...(rate !== undefined ? { rate } : {}),
        ...(pitch !== undefined ? { pitch } : {}),
        ...(volume !== undefined ? { volume } : {}),
        ...(typeof input.format === 'string' && input.format.trim()
          ? { format: input.format.trim().toLowerCase() }
          : {})
      },
      createHostContext(controller, text)
    ), controller.signal)
    if (!output || typeof output.base64 !== 'string' || !output.base64.trim()) {
      throw new TtsUnsupportedError(`语音合成服务「${reg.name}」返回了空音频`)
    }
    const mime =
      typeof output.mime === 'string' && output.mime.startsWith('audio/')
        ? output.mime
        : 'audio/mpeg'
    const format =
      typeof output.format === 'string' && output.format.trim()
        ? output.format.trim().toLowerCase()
        : formatFromMime(mime)
    appLog.info(LOG_SCOPE, `语音合成完成：${reg.name}`, `${context}; elapsedMs=${Date.now() - startedAt}; mime=${mime}; audioBytes≈${Math.floor(output.base64.length * 3 / 4)}`)
    return {
      providerId: provider.id,
      providerName: reg.name,
      mime,
      format,
      audioBase64: output.base64
    }
  } catch (error) {
    const detail = ttsDiagnostic(controller.signal.aborted ? controller.signal.reason : error, text)
    appLog.error(LOG_SCOPE, `语音合成失败：${reg.name}`, `${context}; elapsedMs=${Date.now() - startedAt}\n${detail}`)
    throw new TtsRequestFailedError(`语音合成「${reg.name}」失败：${detail.split('\n')[0]}（请求 ${requestId}，详见日志 → 语音合成）`)
  } finally {
    finished = true
    clearTimeout(timer)
    unregister()
  }
}

/** 测试某个 provider 的连通性：调 `test(host)` */
export async function testTtsProvider(id: string): Promise<{ ok: true; message?: string }> {
  const providers = await getRegisteredTtsProviders()
  const provider = providers.find((item) => item.id === id)
  if (!provider) throw new TtsProviderNotFoundError(id)
  const reg = provider.registration
  if (reg.configured === false) throw new TtsProviderNotConfiguredError(provider)
  if (typeof reg.test !== 'function') {
    return { ok: true, message: '该合成服务没有提供连接测试' }
  }
  const requestId = randomUUID()
  const startedAt = Date.now()
  const context = `requestId=${requestId}; provider=${provider.id}; plugin=${provider.pluginId}`
  appLog.info(LOG_SCOPE, `开始语音合成连接测试：${reg.name}`, context)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('测试超时')), 20_000)
  timer.unref?.()
  try {
    const message = await awaitTts(() => reg.test!(createHostContext(controller)), controller.signal)
    const text = typeof message === 'string' ? message.trim() : ''
    appLog.info(LOG_SCOPE, `语音合成连接测试完成：${reg.name}`, `${context}; elapsedMs=${Date.now() - startedAt}`)
    return { ok: true, ...(text ? { message: text } : {}) }
  } catch (error) {
    const detail = ttsDiagnostic(controller.signal.aborted ? controller.signal.reason : error)
    appLog.error(LOG_SCOPE, `语音合成连接测试失败：${reg.name}`, `${context}; elapsedMs=${Date.now() - startedAt}\n${detail}`)
    throw new TtsRequestFailedError(`语音合成「${reg.name}」连接测试失败：${detail.split('\n')[0]}（请求 ${requestId}，详见日志 → 语音合成）`)
  } finally {
    clearTimeout(timer)
  }
}
