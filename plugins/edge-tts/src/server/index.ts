type Tr = (key: string, vars?: Record<string, string | number>) => string
const fallbackTr: Tr = (key, vars) => {
  const template = messages.zh[key as keyof typeof messages.zh] ?? key
  return vars ? template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : template
}
import { messages } from '../locales'
/**
 * 内置插件：Edge TTS 语音合成（`@andresaya/edge-tts`）。
 *
 * 通过 `ctx.tts.register()` 往宿主注入一个语音合成 provider。Edge TTS 走微软公开的
 * 在线语音服务，**不需要 API Key**；插件设置只提供常用音色、语速、音调、音量与输出格式。
 *
 * 依赖 `@andresaya/edge-tts` 写在插件根 `package.json` 的 `dependencies` 里，由
 * 用户手动安装本插件时，由服务端装进本插件目录的 `node_modules`。
 */
import { createRequire } from 'node:module'
import { Constants, EdgeTTS } from '@andresaya/edge-tts'
import { createConcurrencyLimiter, withEdgeTtsRetry } from './policy'

const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural'
const DEFAULT_FORMAT = 'mp3'
const MAX_TEXT_CHARS = 5000

interface EdgeTtsConfig {
  voice?: string
  rate?: number | string
  pitch?: number | string
  volume?: number | string
  format?: string
}

interface TtsSettings {
  voice: string
  rate: number
  pitch: number
  volume: number
  format: string
}

interface TtsSynthesizeOptions {
  text: string
  voice?: string
  language?: string
  rate?: number
  pitch?: number
  volume?: number
  format?: string
}

interface TtsHostContext {
  signal: AbortSignal
  log(level: 'info' | 'warn' | 'error', message: string): void
}

interface PluginCtx {
  has?(name: string): boolean
  i18n?: { provide(m: unknown): void; t: Tr }
  logger: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }
  inject(deps: string[], cb: (ctx: PluginCtx) => void | (() => void)): unknown
  ui: { setting(item: unknown): unknown }
  tts: {
    register(input: {
      id: string
      name: string
      description?: string
      capabilities?: {
        streaming?: boolean
        formats?: readonly string[]
        languages?: readonly string[] | 'auto'
        maxTextChars?: number
      }
      configured?: boolean
      missingReason?: string
      test?(host: TtsHostContext): Promise<string | void> | string | void
      synthesize(options: TtsSynthesizeOptions, host: TtsHostContext): Promise<{
        base64: string
        mime: string
        format?: string
      }>
    }): unknown
  }
}

function pick(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function numberInRange(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function readSettings(config?: EdgeTtsConfig): TtsSettings {
  return {
    voice: pick(config?.voice) || DEFAULT_VOICE,
    rate: numberInRange(config?.rate, -100, 200, 0),
    pitch: numberInRange(config?.pitch, -100, 100, 0),
    volume: numberInRange(config?.volume, -100, 100, 0),
    format: pick(config?.format).toLowerCase() === 'webm' ? 'webm' : DEFAULT_FORMAT
  }
}

/**
 * `api.msedgeservices.com` 走 Akamai CDN，部分边缘 IP 的 TCP 握手要 300ms–1.3s。
 * Node 默认开启 Happy Eyeballs（autoSelectFamily=true，单次尝试 250ms 超时），慢节点会在 250ms 被
 * 判成 ETIMEDOUT，随后回落到本机不可达的 IPv6（ENETUNREACH）直接抛 AggregateError。
 * 这里从 edge-tts 自带依赖里取 `ws`（不额外声明包），强制 IPv4 并关闭 250ms 的 Happy Eyeballs 掐断。
 */
interface TtsWebSocket {
  binaryType: string
  readonly readyState: number
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onclose: ((event: { code?: number; reason?: unknown }) => void) | null
  send(data: string): void
  close(): void
}

const moduleRequire = createRequire(import.meta.url)
const edgeRequire = createRequire(moduleRequire.resolve('@andresaya/edge-tts'))
const WsSocket = edgeRequire('ws') as unknown as new (
  url: string,
  options?: Record<string, unknown>
) => TtsWebSocket

class EdgeTtsClient extends EdgeTTS {
  protected override openSocket(url: string): TtsWebSocket {
    return new WsSocket(url, {
      headers: { ...Constants.getBaseHeaders(), ...Constants.WSS_HEADERS },
      family: 4,
      autoSelectFamily: false,
      handshakeTimeout: 15000
    })
  }
}

/** 串行发起合成（播放当前段时预合成下一段不受影响），降低免费接口握手 429 的概率。 */
const edgeTtsLimiter = createConcurrencyLimiter(1)

/** 数字 → Edge TTS 的百分比 / Hz 表达（`0%` / `+10%` / `-5Hz`） */
function signed(value: number, unit: string): string {
  return `${value >= 0 ? '+' : ''}${value}${unit}`
}

function outputFormatOf(format: string): string {
  return format === 'webm'
    ? Constants.OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS
    : Constants.OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3
}

function synthesizeWith(options: TtsSynthesizeOptions, settings: TtsSettings, host: TtsHostContext) {
  const voice = pick(options.voice) || settings.voice
  const rate = typeof options.rate === 'number' ? options.rate : settings.rate
  const pitch = typeof options.pitch === 'number' ? options.pitch : settings.pitch
  const volume = typeof options.volume === 'number' ? options.volume : settings.volume
  const format = pick(options.format).toLowerCase() === 'webm' || (options.format === undefined && settings.format === 'webm')
    ? 'webm'
    : DEFAULT_FORMAT
  return (async () => {
    let result: Awaited<ReturnType<EdgeTTS['generate']>>
    try {
      result = await edgeTtsLimiter.run(
        () => withEdgeTtsRetry(
          () => new EdgeTtsClient().generate(options.text, voice, {
            rate: signed(rate, '%'),
            pitch: signed(pitch, 'Hz'),
            volume: signed(volume, '%'),
            outputFormat: outputFormatOf(format),
            signal: host.signal
          }),
          {
            signal: host.signal,
            onRetry: info => {
              host.log('warn', `Edge TTS 请求未成功，${info.delayMs}ms 后重试（第 ${info.attempt}/${info.maxAttempts} 次${info.rateLimited ? '，服务端限流' : '，网络抖动'}）`)
            }
          }
        ),
        host.signal
      )
    } catch (error) {
      if (host.signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
      // 隔离进程 RPC 仅传 Error.message：在这里保留网络错误码和 cause，否则到宿主只剩空 500。
      const describe = (value: unknown, depth = 0): string => {
        if (depth > 3 || value == null) return ''
        if (typeof value !== 'object') return String(value)
        const e = value as { name?: string; message?: string; code?: string; cause?: unknown; errors?: unknown[] }
        return [e.name, e.message, e.code, e.cause ? describe(e.cause, depth + 1) : '',
          ...(Array.isArray(e.errors) ? e.errors.slice(0, 4).map(item => describe(item, depth + 1)) : [])].filter(Boolean).join(': ').slice(0, 4000)
      }
      const detail = describe(error) || '上游未提供错误说明'
      throw new Error(`Edge TTS 请求失败（voice=${voice}, format=${format}）：${detail}`)
    }
    const bytes = Buffer.from(result.audio)
    const detectedFormat = typeof result.format === 'string' && result.format.trim()
      ? result.format.trim().toLowerCase()
      : format
    return {
      base64: bytes.toString('base64'),
      mime: detectedFormat === 'webm' ? 'audio/webm' : 'audio/mpeg',
      format: detectedFormat
    }
  })()
}

export default {
  name: 'Edge TTS 语音合成',

  /** 顶层不声明依赖：设置项与 provider 分别用 `ctx.inject` 声明所需服务 */
  inject: [],

  apply(ctx: PluginCtx, config?: EdgeTtsConfig) {
    if (ctx.has?.('i18n')) ctx.i18n?.provide(messages)
    const tr: Tr = ctx.has?.('i18n') ? (k, v) => ctx.i18n!.t(k, v) : fallbackTr
    const settings = readSettings(config)

    ctx.inject(['tts'], (c) => {

      c.tts.register({
        id: 'edge',
        name: 'Edge TTS',
        description: tr('provider.description'),
        capabilities: {
          streaming: false,
          formats: ['mp3', 'webm'],
          languages: 'auto',
          maxTextChars: MAX_TEXT_CHARS
        },
        configured: true,
        async test(host) {
          const output = await synthesizeWith(
            { text: '你好，这是一次语音合成连接测试。' },
            settings,
            host
          )
          if (!output.base64) throw new Error(tr('error.noAudio'))
          return tr('test.ok')
        },
        synthesize(options, host) {
          if (options.text.length > MAX_TEXT_CHARS) {
            throw new Error(`文本超过长度上限（${MAX_TEXT_CHARS} 字符）`)
          }
          return synthesizeWith(options, settings, host)
        }
      })
    })
  }
}
