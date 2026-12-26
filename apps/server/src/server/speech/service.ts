/**
 * 语音转写的**调度层**：选 provider → 开一次识别会话 → 累积 PCM → 收尾 / 取消。
 *
 * 本文件不实现任何厂商逻辑：识别能力来自插件注册表（`providers.ts` 的快照），这里只负责
 * 宿主侧的公共契约：
 * - 选谁：WS `start` 帧显式指定的 providerId → 偏好 `fizz.agent.speechProvider` →
 *   第一个已配置的 provider；
 * - 音频：客户端按 ~20ms 发 Float32 PCM，这里累积整段（`concatPcm`），同时把每片交给
 *   流式适配器的 `feed`；
 * - 上限：按 provider 声明的 `maxDurationSec`（缺省 5 分钟）硬拦，超了报错而不是悄悄截断；
 * - 生命周期：`finish` 拿最终文本；`cancel` 中止（abort 信号 + 调适配器 `cancel`）；
 *   插件运行时失效时由 `invalidateSpeechProviders` 统一取消进行中的会话。
 */
import {
  SPEECH_AUTO_PROVIDER_ID,
  SPEECH_BROWSER_PROVIDER_ID,
  SPEECH_MAX_DURATION_SECONDS,
  SPEECH_SAMPLE_RATE,
  type SpeechStartOptions
} from '@fizz/contracts'
import type { SpeechHostContext, SpeechSession } from '@fizz/plugin'
import { appLog } from '@fizz/workspace'
import { domain } from '@/lib/server/state'
import { concatPcm, encodeWav } from './audio'
import { registerActiveSpeechSession } from './active'
import {
  getRegisteredSpeechProviders,
  type RegisteredSpeechProvider
} from './providers'

const LOG_SCOPE = 'speech'

/** 请求的 provider 不存在（插件被停用 / 卸载，或 id 写错） */
export class SpeechProviderNotFoundError extends Error {
  constructor(id: string) {
    super(`没有这个语音识别服务：${id}（对应插件可能已被停用或卸载）`)
    this.name = 'SpeechProviderNotFoundError'
  }
}

/** provider 存在但配置不齐（缺密钥等） */
export class SpeechProviderNotConfiguredError extends Error {
  constructor(provider: RegisteredSpeechProvider) {
    const reason = provider.registration.missingReason?.trim() || '配置不完整'
    super(`语音识别服务「${provider.registration.name}」还不能用：${reason}`)
    this.name = 'SpeechProviderNotConfiguredError'
  }
}

/** 没有任何可用的识别服务（没装 / 没配任何 provider 插件） */
export class SpeechUnsupportedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'SpeechUnsupportedError'
  }
}

/** 录音超过该服务的时长上限 */
export class SpeechAudioTooLongError extends Error {
  constructor(providerName: string, maxDurationSec: number) {
    super(`录音超过「${providerName}」的时长上限（${maxDurationSec} 秒），请缩短后重试`)
    this.name = 'SpeechAudioTooLongError'
  }
}

/** 一次录音的会话句柄（WS 通道持有它） */
export interface SpeechTranscription {
  providerId: string
  providerName: string
  /** 是否会在 `feed` 阶段产出中间结果 */
  streaming: boolean
  /** 本次录音的时长上限（秒） */
  maxDurationSec: number
  feed(pcm: Float32Array): Promise<{ committed: string; tentative: string } | null>
  finish(): Promise<string>
  /** 用户中途放弃 / 连接断开：中止识别（不返回文本） */
  cancel(reason?: string): Promise<void>
}

function createHostContext(controller: AbortController): SpeechHostContext {
  return {
    signal: controller.signal,
    log(level, message) {
      if (level === 'error') appLog.error(LOG_SCOPE, message)
      else if (level === 'warn') appLog.warn(LOG_SCOPE, message)
      else appLog.info(LOG_SCOPE, message)
    },
    audio: {
      encodeWav: (pcm, opts) => encodeWav(pcm, opts?.sampleRate ?? SPEECH_SAMPLE_RATE)
    }
  }
}

/**
 * 选一个服务端 provider。
 *
 * - 显式 `providerId`：找不到 → NotFound；未配置 → NotConfigured；
 * - 偏好指向具体 provider：同上（用户明确选了它，不静默换别的）；
 * - 偏好是 `auto` / 指向已不存在的 provider：第一个已配置的；全都没配 → 报第一个的
 *   `missingReason`（比一句「没有可用服务」更好定位）。
 */
async function resolveProvider(explicitId?: string): Promise<RegisteredSpeechProvider> {
  const providers = await getRegisteredSpeechProviders()
  if (explicitId) {
    const found = providers.find((item) => item.id === explicitId)
    if (!found) throw new SpeechProviderNotFoundError(explicitId)
    if (found.registration.configured === false) throw new SpeechProviderNotConfiguredError(found)
    return found
  }
  const pref = domain.getPrefs()['fizz.agent.speechProvider'] || SPEECH_AUTO_PROVIDER_ID
  if (pref !== SPEECH_AUTO_PROVIDER_ID && pref !== SPEECH_BROWSER_PROVIDER_ID) {
    const found = providers.find((item) => item.id === pref)
    if (found) {
      if (found.registration.configured === false) throw new SpeechProviderNotConfiguredError(found)
      return found
    }
  }
  const ready = providers.find((item) => item.registration.configured !== false)
  if (ready) return ready
  if (providers.length) throw new SpeechProviderNotConfiguredError(providers[0]!)
  throw new SpeechUnsupportedError(
    '没有可用的语音识别服务：请到「设置 → 语音」启用并配置一个识别服务插件'
  )
}

/**
 * 开始一次转写。
 *
 * 调用方（WS 通道）拿到句柄后：`feed` 若干次 → `finish` 拿最终文本；中途放弃调 `cancel`。
 */
export async function openTranscription(options: SpeechStartOptions = {}): Promise<SpeechTranscription> {
  const provider = await resolveProvider(options.providerId)
  const reg = provider.registration
  const controller = new AbortController()
  const host = createHostContext(controller)
  const maxDurationSec =
    typeof reg.capabilities?.maxDurationSec === 'number' &&
    Number.isFinite(reg.capabilities.maxDurationSec) &&
    reg.capabilities.maxDurationSec > 0
      ? reg.capabilities.maxDurationSec
      : SPEECH_MAX_DURATION_SECONDS

  const session: SpeechSession = await reg.open(
    {
      ...(options.language ? { language: options.language } : {}),
      ...(options.hints && options.hints.length > 0 ? { hints: [...options.hints] } : {}),
      sampleRate: SPEECH_SAMPLE_RATE
    },
    host
  )
  if (!session || typeof session.finish !== 'function') {
    throw new SpeechUnsupportedError(`语音识别服务「${reg.name}」返回了无效的会话（缺少 finish）`)
  }

  const streaming = session.streaming ?? reg.capabilities?.streaming === true
  const maxSamples = Math.floor(maxDurationSec * SPEECH_SAMPLE_RATE)
  const chunks: Float32Array[] = []
  let samples = 0
  let finished = false
  let cancelled = false

  const unregister = registerActiveSpeechSession({
    pluginId: provider.pluginId,
    cancel: (reason) => cancel(reason)
  })

  const cancel = async (reason?: string): Promise<void> => {
    if (finished) return
    finished = true
    cancelled = true
    unregister()
    if (reason) appLog.info(LOG_SCOPE, '语音转写已取消', `${provider.id} · ${reason}`)
    try {
      controller.abort(new Error(reason ?? 'cancelled'))
    } catch {
      controller.abort()
    }
    try {
      await session.cancel?.()
    } catch (err) {
      appLog.warn(
        LOG_SCOPE,
        `取消语音转写失败（${reg.name}）`,
        err instanceof Error ? err.message : String(err)
      )
    }
  }

  return {
    providerId: provider.id,
    providerName: reg.name,
    streaming,
    maxDurationSec,
    async feed(pcm) {
      if (finished || cancelled) return null
      if (pcm.length === 0) return null
      if (samples + pcm.length > maxSamples) {
        throw new SpeechAudioTooLongError(reg.name, maxDurationSec)
      }
      chunks.push(pcm)
      samples += pcm.length
      if (!session.feed) return null
      const preview = await session.feed(pcm)
      if (!preview) return null
      return {
        committed: typeof preview.committed === 'string' ? preview.committed : '',
        tentative: typeof preview.tentative === 'string' ? preview.tentative : ''
      }
    },
    async finish() {
      if (finished) return ''
      finished = true
      unregister()
      const pcm = concatPcm(chunks)
      const text = await session.finish({ pcm, durationSec: samples / SPEECH_SAMPLE_RATE })
      return typeof text === 'string' ? text.trim() : ''
    },
    cancel
  }
}

/**
 * 设置页「测试连接」：调 provider 的 `test(host)`。
 *
 * 没有 `test` 的适配器返回 ok + 提示（不算失败）；`test` 抛错原话回给前端。
 */
export async function testSpeechProvider(
  id: string
): Promise<{ ok: true; message?: string }> {
  const providers = await getRegisteredSpeechProviders()
  const provider = providers.find((item) => item.id === id)
  if (!provider) throw new SpeechProviderNotFoundError(id)
  const reg = provider.registration
  if (reg.configured === false) throw new SpeechProviderNotConfiguredError(provider)
  if (typeof reg.test !== 'function') {
    return { ok: true, message: '该识别服务没有提供连接测试' }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('测试超时')), 20_000)
  timer.unref?.()
  try {
    const message = await reg.test(createHostContext(controller))
    const text = typeof message === 'string' ? message.trim() : ''
    return { ok: true, ...(text ? { message: text } : {}) }
  } finally {
    clearTimeout(timer)
  }
}
