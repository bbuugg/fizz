type Tr = (key: string, vars?: Record<string, string | number>) => string
const fallbackTr: Tr = (key, vars) => {
  const template = messages.zh[key as keyof typeof messages.zh] ?? key
  return vars ? template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : template
}
import { messages } from '../locales'
/**
 * 外置插件：百度语音识别（短语音识别标准版 `vop.baidu.com/server_api`）。
 *
 * 与内置的「腾讯云语音识别」插件是同一个扩展点：`apply(ctx, config)` 里通过
 * `ctx.speech.register()` 往宿主注入一个 provider，客户端采到的 16kHz 单声道 PCM 经
 * WS `/api/speech/stream` 交给这里，这里把整段音频编成 WAV、Base64 后 POST 给百度，
 * 拿回 `result[0]` 作为识别文本（非流式：`streaming: false`）。
 *
 * ## 鉴权
 *
 * 百度短语音识别要先用应用的 API Key / Secret Key 换 OAuth `access_token`
 * （`POST https://aip.baidubce.com/oauth/2.0/token`，有效期 30 天），识别请求里带
 * `token` 字段。token 在插件进程内按「API Key + Secret Key」缓存，过期前 5 分钟自动换新；
 * 识别返回 3302（token 失效）时清缓存并重试一次。
 *
 * ## 依赖
 *
 * 不依赖任何 npm 包（用 Node 内置的 `fetch`），所以 `package.json` 没有 `dependencies`，
 * 装进用户级插件目录即可直接用。
 *
 * ## 配置从哪来
 *
 * 全部走设置页（`plugin.json` 静态 `settings` 声明，宿主保存后作为 `apply(ctx, config)` 的第二个参数
 * 传进来），**不读环境变量**；API Key / Secret Key 是密钥项（落盘加密、不下发浏览器）。
 */

const TOKEN_URL = 'https://aip.baidubce.com/oauth/2.0/token'
const API_URL = 'https://vop.baidu.com/server_api'
const TOKEN_TIMEOUT_MS = 15_000
const RECOGNIZE_TIMEOUT_MS = 30_000
/** 短语音识别标准版原始音频上限（10MB；60 秒 16k 16bit 单声道 WAV 约 1.9MB，远低于此） */
const MAX_AUDIO_BYTES = 10 * 1024 * 1024
/** 提前多久换 token（毫秒）：避免临界过期时正好用失效 token */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000
const DEFAULT_CUID = 'fizz-baidu-speech'

/** 语言偏好 → 百度 dev_pid（插件设置里显式选了模型时以设置为准） */
const LANGUAGE_DEV_PID: Record<string, number> = {
  zh: 1537,
  en: 1737,
  yue: 1637
}
const DEFAULT_DEV_PID = 1537
const ALLOWED_DEV_PID = [1536, 1537, 1637, 1737, 1837, 1936, 80001]

interface BaiduConfig {
  apiKey?: string
  secretKey?: string
  devPid?: string
  cuid?: string
}

interface BaiduSettings {
  apiKey: string
  secretKey: string
  /** `auto` 或具体 dev_pid（字符串，与设置项的值一致） */
  devPid: string
  cuid: string
}

interface SpeechHostContext {
  signal: AbortSignal
  log(level: 'info' | 'warn' | 'error', message: string): void
  audio: {
    encodeWav(pcm: Float32Array, opts?: { sampleRate?: number }): Uint8Array
  }
}

interface SpeechOpenOptions {
  language?: string
  hints?: readonly string[]
  sampleRate: number
}

interface SpeechAudio {
  pcm: Float32Array
  durationSec: number
}

interface PluginCtx {
  has?(name: string): boolean
  i18n?: { provide(m: unknown): void; t: Tr }
  logger: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }
  inject(deps: string[], cb: (ctx: PluginCtx) => void | (() => void)): unknown
  ui: { icon(uri: string): unknown; setting(item: unknown): unknown }
  speech: {
    register(input: {
      id: string
      name: string
      description?: string
      capabilities?: {
        streaming?: boolean
        languages?: readonly string[] | 'auto'
        maxDurationSec?: number
        hints?: boolean
      }
      configured?: boolean
      missingReason?: string
      test?(host: SpeechHostContext): Promise<string | void> | string | void
      open(
        options: SpeechOpenOptions,
        host: SpeechHostContext
      ): Promise<{
        streaming?: boolean
        finish(audio: SpeechAudio): Promise<string> | string
        cancel?(): Promise<void> | void
      }>
    }): unknown
  }
}

function pick(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function readSettings(config?: BaiduConfig): BaiduSettings {
  const devPidRaw = pick(config?.devPid)
  const devPid =
    devPidRaw === 'auto' || ALLOWED_DEV_PID.includes(Number(devPidRaw)) ? devPidRaw || 'auto' : 'auto'
  const cuidRaw = pick(config?.cuid) || DEFAULT_CUID
  return {
    apiKey: pick(config?.apiKey),
    secretKey: pick(config?.secretKey),
    devPid,
    // 百度要求 cuid 不超过 60 字符
    cuid: cuidRaw.slice(0, 60)
  }
}

function missingReason(settings: BaiduSettings, tr: Tr): string | null {
  const missing: string[] = []
  if (!settings.apiKey) missing.push('API Key')
  if (!settings.secretKey) missing.push('Secret Key')
  return missing.length ? tr('missing.fields', { fields: missing.join(tr('missing.join')) }) : null
}

/** 本次转写用哪个模型：显式设置优先，否则按语言偏好映射，认不出回落普通话 */
function resolveDevPid(settings: BaiduSettings, language?: string): number {
  if (settings.devPid && settings.devPid !== 'auto') {
    const explicit = Number(settings.devPid)
    if (ALLOWED_DEV_PID.includes(explicit)) return explicit
  }
  const key = (language ?? '').trim().toLowerCase().split('-')[0] ?? ''
  return LANGUAGE_DEV_PID[key] ?? DEFAULT_DEV_PID
}

/** OAuth 换 token 的错误 → 人话 */
function explainTokenError(code: string, description: string): Error {
  const hints: Record<string, string> = {
    invalid_client: 'API Key 或 Secret Key 不正确（百度鉴权失败），请重新复制完整的密钥',
    invalid_grant: 'API Key / Secret Key 已失效或应用被停用，请到百度智能云控制台检查',
    unauthorized_client: '该应用未开通语音识别权限，请到百度智能云控制台检查「语音技术」应用',
    unsupported_grant_type: '百度鉴权请求格式有误，请重试'
  }
  const hint = hints[code]
  if (hint) {
    const detail = description ? `（${description}）` : ''
    const wrapped = new Error(`${hint}${detail}`) as Error & { code?: string }
    wrapped.code = code
    return wrapped
  }
  const wrapped = new Error(
    code ? `百度鉴权失败：${code}${description ? `（${description}）` : ''}` : `百度鉴权失败${description ? `：${description}` : ''}`
  ) as Error & { code?: string }
  if (code) wrapped.code = code
  return wrapped
}

/** 短语音识别 `err_no` → 人话（认不出的保留原码 + 原文） */
function explainApiError(errNo: number, data: Record<string, unknown>): Error {
  const hints: Record<number, string> = {
    3300: '请求参数有误，请检查百度语音插件的设置',
    3301: '音频格式或参数有误，请重试',
    3302: '百度鉴权失败（access token 无效），请检查 API Key / Secret Key',
    3303: '百度语音服务端出错，请稍后再试',
    3304: '请求超限：免费额度 / 配额已用完，请到百度智能云控制台检查',
    3305: '请求过于频繁（超出 QPS 限制），请稍后再试',
    3307: '百度语音服务端出错，请稍后再试',
    3308: '音频数据有误（可能过长或为空），请缩短录音后重试',
    3309: '音频格式或采样率不受支持，请重试',
    3310: '音频质量太差或没有检测到有效语音，请重新说一遍',
    3311: '音频过长，超过短语音识别的时长上限（60 秒）',
    3312: '鉴权失败或未开通语音服务，请检查百度智能云账号与应用状态',
    3313: '百度语音服务端出错，请稍后再试',
    3314: '音频数据有误，请重试',
    3315: '百度语音服务端出错，请稍后再试',
    3316: '请求参数有误，请检查百度语音插件的设置'
  }
  const msg = typeof data.err_msg === 'string' ? data.err_msg.trim() : ''
  const sn = typeof data.sn === 'string' ? data.sn.trim() : ''
  const hint = hints[errNo] ?? '百度语音识别失败'
  const detail = [`错误码 ${errNo}`, msg, sn ? `sn ${sn}` : ''].filter(Boolean).join(' · ')
  const wrapped = new Error(`${hint}（${detail}）`) as Error & { code?: number }
  wrapped.code = errNo
  return wrapped
}

/** 把网络层异常翻成人话（取消 / 超时 / 连接失败分开说） */
function wrapNetworkError(error: unknown, host: SpeechHostContext): Error {
  if (host.signal.aborted) return new Error('语音转写已取消')
  const err = error as { name?: string; message?: string; cause?: { code?: string; message?: string } } | null
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return new Error('请求百度语音识别超时，请检查网络后重试')
  }
  const message = err?.message || String(error)
  const cause = err?.cause?.code || err?.cause?.message
  return new Error(`请求百度语音识别失败：${message}${cause ? `（${cause}）` : ''}`)
}

/** 同时响应「宿主取消」与「请求超时」的 signal */
function requestSignal(host: SpeechHostContext, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([host.signal, timeout])
  // 极老运行时没有 AbortSignal.any：退回只带超时的 signal（宿主取消由 finish 的调用方兜底）
  return timeout
}

interface CachedToken {
  token: string
  expiresAt: number
}

/** 进程内 token 缓存：key = API Key + Secret Key（换凭据自然换一份） */
const tokenCache = new Map<string, CachedToken>()

function cacheKey(settings: BaiduSettings): string {
  return `${settings.apiKey}\n${settings.secretKey}`
}

async function fetchToken(settings: BaiduSettings, host: SpeechHostContext): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: settings.apiKey,
    client_secret: settings.secretKey
  })
  let response: Response
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body,
      signal: requestSignal(host, TOKEN_TIMEOUT_MS)
    })
  } catch (error) {
    throw wrapNetworkError(error, host)
  }
  const text = await response.text()
  let data: Record<string, unknown> | null = null
  try {
    data = JSON.parse(text) as Record<string, unknown>
  } catch {
    data = null
  }
  const token = typeof data?.access_token === 'string' ? data.access_token : ''
  if (!token) {
    const code = typeof data?.error === 'string' ? data.error : ''
    const description =
      typeof data?.error_description === 'string' ? data.error_description : text.slice(0, 200)
    throw explainTokenError(code, description)
  }
  const expiresIn = typeof data?.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 2592000
  const ttlMs = Math.max(60_000, expiresIn * 1000 - TOKEN_REFRESH_MARGIN_MS)
  if (tokenCache.size > 8) tokenCache.clear()
  tokenCache.set(cacheKey(settings), { token, expiresAt: Date.now() + ttlMs })
  return token
}

async function getToken(
  settings: BaiduSettings,
  host: SpeechHostContext,
  force = false
): Promise<string> {
  const key = cacheKey(settings)
  if (!force) {
    const cached = tokenCache.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.token
  }
  return await fetchToken(settings, host)
}

/** 把整段 PCM 编成 WAV，换 token 后调百度短语音识别 */
async function recognize(
  settings: BaiduSettings,
  options: SpeechOpenOptions,
  audio: SpeechAudio,
  host: SpeechHostContext
): Promise<string> {
  const wav = host.audio.encodeWav(audio.pcm, { sampleRate: options.sampleRate })
  if (wav.byteLength > MAX_AUDIO_BYTES) {
    throw new Error('音频超过百度短语音识别的文件上限（10MB），请缩短录音')
  }
  const devPid = resolveDevPid(settings, options.language)
  const payload = {
    format: 'wav',
    rate: options.sampleRate,
    channel: 1,
    cuid: settings.cuid,
    token: '',
    dev_pid: devPid,
    speech: Buffer.from(wav).toString('base64'),
    len: wav.byteLength
  }

  host.log(
    'info',
    `百度短语音识别：dev_pid=${devPid} duration=${audio.durationSec.toFixed(2)}s bytes=${wav.byteLength}`
  )

  for (let attempt = 0; attempt < 2; attempt += 1) {
    // 第一次用缓存 / 现取 token；返回 3302（token 失效）时强制换新再试一次
    payload.token = await getToken(settings, host, attempt > 0)

    let data: Record<string, unknown>
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: requestSignal(host, RECOGNIZE_TIMEOUT_MS)
      })
      const text = await response.text()
      try {
        data = JSON.parse(text) as Record<string, unknown>
      } catch {
        throw new Error(`百度语音识别返回了无法解析的内容（HTTP ${response.status}）：${text.slice(0, 120)}`)
      }
    } catch (error) {
      throw wrapNetworkError(error, host)
    }

    const errNo = typeof data.err_no === 'number' ? data.err_no : -1
    if (errNo === 0) {
      const result = Array.isArray(data.result) ? data.result : []
      return result
        .map((item) => String(item))
        .join('')
        .trim()
    }
    if (errNo === 3302 && attempt === 0) {
      tokenCache.delete(cacheKey(settings))
      continue
    }
    throw explainApiError(errNo, data)
  }
  throw new Error('百度语音识别失败：access token 无效')
}

export default {
  name: '百度语音识别',

  /** 顶层不声明依赖：设置项声明与 provider 注册各用 `ctx.inject` 声明所需服务 */
  inject: [],

  apply(ctx: PluginCtx, config?: BaiduConfig) {
    if (ctx.has?.('i18n')) ctx.i18n?.provide(messages)
    const tr: Tr = ctx.has?.('i18n') ? (k, v) => ctx.i18n!.t(k, v) : fallbackTr
    const settings = readSettings(config)
    const missing = missingReason(settings, tr)


    ctx.inject(['speech'], (c) => {
      c.speech.register({
        id: 'baidu',
        name: tr('provider.name'),
        description: tr('provider.description'),
        capabilities: {
          streaming: false,
          languages: ['zh', 'en', 'yue'],
          maxDurationSec: 60,
          hints: false
        },
        configured: missing === null,
        ...(missing ? { missingReason: missing } : {}),
        async test(host) {
          // 只换一次 OAuth token：验证 API Key / Secret Key 是否有效，不产生识别计费
          await getToken(settings, host, true)
          host.log('info', '百度语音连接测试通过（OAuth token 获取成功）')
          return tr('test.ok')
        },
        open(options, host) {
          return {
            streaming: false,
            async finish(audio) {
              return await recognize(settings, options, audio, host)
            },
            cancel() {
              // HTTP 请求由 host.signal 中断，这里没有额外资源要释放
            }
          }
        }
      })
    })
  }
}

/** 纯函数暴露给测试：设置解析 / 模型映射 / 错误翻译不依赖宿主即可验证 */
export const __internals = {
  readSettings,
  missingReason,
  resolveDevPid,
  explainTokenError,
  explainApiError
}
