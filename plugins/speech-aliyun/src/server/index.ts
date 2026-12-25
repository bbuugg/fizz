type Tr = (key: string, vars?: Record<string, string | number>) => string
const fallbackTr: Tr = (key, vars) => {
  const template = messages.zh[key as keyof typeof messages.zh] ?? key
  return vars ? template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : template
}
import { messages } from '../locales'
/**
 * 阿里云语音识别插件（智能语音交互 ISI · 实时语音识别）。
 *
 * 通过 `ctx.speech.register()` 往宿主注入一个 provider：客户端采到的 16kHz 单声道 PCM
 * 经 WS `/api/speech/stream` 交给这里，这里用阿里云官方 Node SDK（`alibabacloud-nls`
 * 的 `SpeechTranscription`）建立 WebSocket 实时识别会话，边说边出中间结果，结束后返回
 * 整段文本（`streaming: true`）。
 *
 * ## 鉴权：AccessKey 自动换 Token（推荐），也支持手工临时 Token
 *
 * 阿里云实时语音识别要求 `Appkey` + `Token`。Token 有有效期（不是长期凭证）：
 * - 填了 AccessKey ID / AccessKey Secret：插件调用 `CreateToken` OpenAPI 获取 Token，
 *   按 `ExpireTime` 缓存并在过期前 5 分钟自动续期（实现见下方 POP 签名，不额外依赖 SDK）；
 * - 只填了临时 Token（控制台获取，调试用）：直接用，不自动刷新；过期后按错误提示重填。
 * 两者都填时优先用临时 Token。
 *
 * ## 配置从哪来
 *
 * 全部走设置页（`plugin.json` 静态 `settings` 声明，宿主保存并作为 `apply(ctx, config)` 的第二个参数
 * 传进来），**不读环境变量** —— 桌面端 / 容器 / 无界面部署都是同一个真源。
 * AccessKey / Token 是密钥项（落盘加密、不下发浏览器）。
 *
 * ## 依赖
 *
 * `alibabacloud-nls` 是插件自己的依赖，同时写在 `plugin.json` 与 `package.json` 里：
 * 走「安装插件」时宿主按 `plugin.json.dependencies` 自动装进插件根的 `node_modules`；
 * 本地单独开发时在插件目录 `npm install` 即可。
 */

import { createHmac, randomUUID } from 'node:crypto'
import { SpeechTranscription } from 'alibabacloud-nls'

/** CreateToken OpenAPI（POP RPC 签名）端点 */
const TOKEN_ENDPOINT = 'https://nls-meta.cn-shanghai.aliyuncs.com/'
const TOKEN_API_VERSION = '2019-02-28'
const TOKEN_REGION = 'cn-shanghai'
/** 实时语音识别默认网关（上海） */
const DEFAULT_GATEWAY = 'wss://nls-gateway.cn-shanghai.aliyuncs.com/ws/v1'

const TOKEN_TIMEOUT_MS = 15_000
const START_TIMEOUT_MS = 15_000
const CLOSE_TIMEOUT_MS = 30_000
/** 提前多久刷新 Token（毫秒）：避免临界过期时正好用失效 Token */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000
/** SDK 自动发 ping 的间隔（毫秒） */
const PING_INTERVAL_MS = 6_000

interface AliyunConfig {
  appKey?: string
  accessKeyId?: string
  accessKeySecret?: string
  token?: string
  gateway?: string
  vocabularyId?: string
  punctuation?: boolean | string | number
  itn?: boolean | string | number
  intermediate?: boolean | string | number
}

interface AliyunSettings {
  appKey: string
  accessKeyId: string
  accessKeySecret: string
  token: string
  gateway: string
  vocabularyId: string
  punctuation: boolean
  itn: boolean
  intermediate: boolean
}

interface SpeechInterim {
  committed: string
  tentative: string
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

interface SpeechSession {
  streaming?: boolean
  feed?(pcm: Float32Array): Promise<SpeechInterim | null> | SpeechInterim | null
  finish(audio: SpeechAudio): Promise<string> | string
  cancel?(): Promise<void> | void
}

interface PluginCtx {
  has?(name: string): boolean
  i18n?: { provide(m: unknown): void; t: Tr }
  logger: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }
  inject(deps: string[], cb: (ctx: PluginCtx) => void | (() => void)): unknown
  ui: { setting(item: unknown): unknown }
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
      open(options: SpeechOpenOptions, host: SpeechHostContext): Promise<SpeechSession> | SpeechSession
    }): unknown
  }
}

function pick(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function boolSetting(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true' || text === '1' || text === 'on' || text === 'yes') return true
    if (text === 'false' || text === '0' || text === 'off' || text === 'no') return false
  }
  return fallback
}

function readSettings(config?: AliyunConfig): AliyunSettings {
  return {
    appKey: pick(config?.appKey),
    accessKeyId: pick(config?.accessKeyId),
    accessKeySecret: pick(config?.accessKeySecret),
    token: pick(config?.token),
    gateway: pick(config?.gateway) || DEFAULT_GATEWAY,
    vocabularyId: pick(config?.vocabularyId),
    punctuation: boolSetting(config?.punctuation, true),
    itn: boolSetting(config?.itn, true),
    intermediate: boolSetting(config?.intermediate, true)
  }
}

function missingReason(settings: AliyunSettings, tr: Tr): string | null {
  const missing: string[] = []
  if (!settings.appKey) missing.push('AppKey')
  if (!settings.token) {
    if (!settings.accessKeyId) missing.push('AccessKey ID')
    if (!settings.accessKeySecret) missing.push('AccessKey Secret')
  }
  if (missing.length === 0) return null
  const alternative = settings.token ? '' : tr('missing.alt')
  return `${tr('missing.fields', { fields: missing.join(tr('missing.join')) })}${alternative}`
}

/* ------------------------------------------------------------------ */
/* Token：POP RPC 签名 + 进程内缓存                                      */
/* ------------------------------------------------------------------ */

/** 阿里云 POP 要求的 URL 编码：只保留 `A-Za-z0-9-_.~`，空格必须是 `%20` */
function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

/** 参数按名区分大小写排序并做 POP 编码，得到规范化请求字符串 */
function canonicalize(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key] ?? '')}`)
    .join('&')
}

/** `Signature = Base64(HMAC-SHA1(AccessKeySecret + "&", StringToSign))` */
function signTokenRequest(params: Record<string, string>, accessKeySecret: string): string {
  const canonical = canonicalize(params)
  const stringToSign = `GET&${percentEncode('/')}&${percentEncode(canonical)}`
  return createHmac('sha1', `${accessKeySecret}&`).update(stringToSign).digest('base64')
}

interface CachedToken {
  token: string
  expiresAt: number
}

/** 进程内 Token 缓存：key = AccessKey ID + AccessKey Secret（换凭据自然换一份） */
const tokenCache = new Map<string, CachedToken>()

function tokenCacheKey(settings: AliyunSettings): string {
  return `${settings.accessKeyId}\n${settings.accessKeySecret}`
}

/** CreateToken 的 OpenAPI 错误码 → 人话（认不出的保留原码 + 原文） */
function explainTokenError(code: string, message: string, requestId?: string): Error {
  const hints: Record<string, string> = {
    'InvalidAccessKeyId.NotFound': 'AccessKey ID 不存在，请检查是否填错或已被删除',
    'InvalidAccessKeyId.Inactive': 'AccessKey 已被禁用，请到阿里云 RAM 控制台检查',
    SignatureDoesNotMatch: 'AccessKey Secret 不正确（签名校验失败），请重新复制完整的 AccessKey Secret',
    'InvalidTimeStamp.Expired': '本机时间与阿里云服务器时间相差过大，请同步系统时钟',
    'Forbidden.RAM': '当前 RAM 用户没有调用智能语音交互的权限，请授予 AliyunNLSSpeechServiceAccess',
    NoPermission: '当前账号没有调用智能语音交互的权限，请检查服务开通状态与 RAM 授权',
    Forbidden: '当前账号没有调用智能语音交互的权限，请检查服务开通状态与 RAM 授权',
    'ServiceUnavailable': '阿里云接口暂时不可用，请稍后再试',
    InternalError: '阿里云接口暂时不可用，请稍后再试'
  }
  const hint = hints[code]
  if (hint) {
    const detail = [message && message !== hint ? message : '', requestId ? `RequestId ${requestId}` : '']
      .filter(Boolean)
      .join(' · ')
    const wrapped = new Error(`${hint}${detail ? `（${detail}）` : ''}`) as Error & { code?: string }
    wrapped.code = code
    return wrapped
  }
  const wrapped = new Error(
    code ? `${code}：${message}` : message || '获取阿里云 Token 失败'
  ) as Error & { code?: string }
  if (code) wrapped.code = code
  return wrapped
}

/** 同时响应「宿主取消」与「请求超时」的 signal */
function requestSignal(host: SpeechHostContext, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([host.signal, timeout])
  // 极老运行时没有 AbortSignal.any：退回只带超时的 signal（宿主取消由调用方兜底）
  return timeout
}

/** 把网络层异常翻成人话（取消 / 超时 / 连接失败分开说） */
function wrapNetworkError(error: unknown, host: SpeechHostContext, action: string): Error {
  if (host.signal.aborted) return new Error('语音转写已取消')
  const err = error as
    | { name?: string; message?: string; cause?: { code?: string; message?: string } }
    | null
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return new Error(`${action}超时，请检查网络后重试`)
  }
  const message = err?.message || String(error)
  const cause = err?.cause?.code || err?.cause?.message
  return new Error(`${action}失败：${message}${cause ? `（${cause}）` : ''}`)
}

async function fetchToken(settings: AliyunSettings, host: SpeechHostContext): Promise<string> {
  const params: Record<string, string> = {
    AccessKeyId: settings.accessKeyId,
    Action: 'CreateToken',
    Version: TOKEN_API_VERSION,
    RegionId: TOKEN_REGION,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureVersion: '1.0',
    SignatureNonce: randomUUID(),
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  }
  const canonical = canonicalize(params)
  const signature = signTokenRequest(params, settings.accessKeySecret)
  const url = `${TOKEN_ENDPOINT}?${canonical}&Signature=${percentEncode(signature)}`

  let response: Response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: requestSignal(host, TOKEN_TIMEOUT_MS)
    })
  } catch (error) {
    throw wrapNetworkError(error, host, '请求阿里云获取 Token')
  }
  const text = await response.text()
  let data: Record<string, unknown> | null = null
  try {
    data = JSON.parse(text) as Record<string, unknown>
  } catch {
    data = null
  }
  const tokenObj = data?.Token as { Id?: unknown; ExpireTime?: unknown } | undefined
  const token = typeof tokenObj?.Id === 'string' ? tokenObj.Id : ''
  if (!token) {
    const code = typeof data?.Code === 'string' ? data.Code : `HTTP ${response.status}`
    const message = typeof data?.Message === 'string' ? data.Message : text.slice(0, 200)
    const requestId = typeof data?.RequestId === 'string' ? data.RequestId : undefined
    throw explainTokenError(code, message, requestId)
  }

  const now = Date.now()
  const expireSec = typeof tokenObj?.ExpireTime === 'number' ? tokenObj.ExpireTime : 0
  const expireMs = expireSec > 0 ? expireSec * 1000 : now + 10 * 60 * 1000
  if (expireMs > now + 60_000) {
    if (tokenCache.size > 8) tokenCache.clear()
    tokenCache.set(tokenCacheKey(settings), {
      token,
      expiresAt: Math.max(now + 60_000, expireMs - TOKEN_REFRESH_MARGIN_MS)
    })
  }
  return token
}

async function getToken(
  settings: AliyunSettings,
  host: SpeechHostContext,
  force = false
): Promise<string> {
  if (settings.token) return settings.token
  const key = tokenCacheKey(settings)
  if (force) tokenCache.delete(key)
  if (!force) {
    const cached = tokenCache.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.token
  }
  return await fetchToken(settings, host)
}

/* ------------------------------------------------------------------ */
/* 实时识别 SDK 事件与错误翻译                                           */
/* ------------------------------------------------------------------ */

interface NlsMessage {
  status?: number
  text: string
  result: string
}

/** 解析 SDK 事件回调里的 JSON 字符串（`header.status_text` / `payload.result`） */
function parseNlsMessage(message: string): NlsMessage {
  try {
    const parsed = JSON.parse(message) as {
      header?: { status?: unknown; status_text?: unknown }
      payload?: { result?: unknown }
    }
    const status = typeof parsed.header?.status === 'number' ? parsed.header.status : undefined
    const text = typeof parsed.header?.status_text === 'string' ? parsed.header.status_text : ''
    const result = typeof parsed.payload?.result === 'string' ? parsed.payload.result : ''
    return { ...(status !== undefined ? { status } : {}), text, result }
  } catch {
    return { text: message, result: '' }
  }
}

/** 识别任务失败（TaskFailed / failed 事件）→ 人话（保留原始状态码与描述） */
function explainTaskError(message: string): Error {
  const { status, text } = parseNlsMessage(message)
  const raw = text || message
  const detail = status !== undefined && !raw.includes(String(status)) ? `${status} ${raw}` : raw
  let hint = ''
  if (status === 40020105 || /appkey.*(not exist|invalid)|appkey_not_exist/i.test(raw)) {
    hint = 'Appkey 不存在：请检查项目 Appkey，并确认 Appkey 与 AccessKey 属于同一个阿里云账号'
  } else if (/token.*(invalid|expired|not exist)|invalid.*token|expired.*token/i.test(raw)) {
    hint = 'Token 无效或已过期：请检查 Token，或改用 AccessKey 让插件自动获取并续期'
  } else if (status === 40000001 || /access_denied/i.test(raw)) {
    hint = 'Token 无效、已过期或无权访问：请检查 Appkey / Token 是否属于同一账号，或改用 AccessKey 自动获取 Token'
  } else if (/permission|forbidden|unauthorized/i.test(raw)) {
    hint = '当前账号没有智能语音交互权限：请到阿里云控制台检查服务开通状态与 RAM 授权'
  } else if (/quota|limit|too many|flow control|throttl/i.test(raw)) {
    hint = '请求过于频繁或额度已用完，请稍后再试'
  } else if (/internal|server error|service unavailable/i.test(raw)) {
    hint = '阿里云语音识别服务端出错，请稍后再试'
  }
  const errorText = hint
    ? `${hint}（${detail}）`
    : `阿里云语音识别失败${status !== undefined ? `（${detail}）` : `：${raw}`}`
  const wrapped = new Error(errorText) as Error & { code?: number }
  if (status !== undefined) wrapped.code = status
  return wrapped
}

/* ------------------------------------------------------------------ */
/* 音频与识别参数                                                        */
/* ------------------------------------------------------------------ */

/** Float32 PCM（[-1, 1]）→ 16-bit 小端有符号 PCM（阿里云实时识别要求裸 PCM） */
function pcmToInt16LE(pcm: Float32Array): Buffer {
  const out = Buffer.allocUnsafe(pcm.length * 2)
  for (let i = 0; i < pcm.length; i += 1) {
    const raw = pcm[i] ?? 0
    const finite = Number.isFinite(raw) ? raw : 0
    const clamped = finite > 1 ? 1 : finite < -1 ? -1 : finite
    // 负半轴用 32768、正半轴用 32767：-1 能取到 -32768，+1 不会溢出成 -32768
    const scaled = Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767)
    out.writeInt16LE(scaled, i * 2)
  }
  return out
}

/** 组装实时识别 StartTranscription 参数（在 SDK 默认参数上覆盖插件设置） */
function buildStartParams(
  settings: AliyunSettings,
  options: SpeechOpenOptions,
  defaults: Record<string, unknown>
): Record<string, unknown> {
  const params: Record<string, unknown> = {
    ...defaults,
    format: 'pcm',
    sample_rate: options.sampleRate > 0 ? options.sampleRate : 16000,
    enable_intermediate_result: settings.intermediate,
    enable_punctuation_prediction: settings.punctuation,
    enable_inverse_text_normalization: settings.itn
  }
  if (settings.vocabularyId) params.vocabulary_id = settings.vocabularyId
  return params
}

/* ------------------------------------------------------------------ */
/* 一次识别会话                                                          */
/* ------------------------------------------------------------------ */

async function openSession(
  settings: AliyunSettings,
  options: SpeechOpenOptions,
  host: SpeechHostContext
): Promise<Required<Pick<SpeechSession, 'streaming' | 'feed' | 'finish' | 'cancel'>>> {
  const token = await getToken(settings, host)
  const client = new SpeechTranscription({
    url: settings.gateway,
    appkey: settings.appKey,
    token
  })

  let state: 'starting' | 'open' | 'finishing' | 'done' = 'starting'
  let started = false
  let completed = false
  let closed = false
  let disposed = false
  let failure: Error | null = null
  const sentences: string[] = []
  let tentative = ''
  const waiters = new Set<() => void>()
  const wake = (): void => {
    for (const fn of [...waiters]) fn()
  }

  const disposeClient = (): void => {
    if (disposed) return
    disposed = true
    try {
      client.shutdown()
    } catch {
      // 已经断开 / 底层 socket 已销毁
    }
  }

  const onAbort = (): void => {
    abortSession(new Error('语音转写已取消'))
  }

  const cleanupSignal = (): void => {
    host.signal.removeEventListener('abort', onAbort)
  }

  function abortSession(error: Error): void {
    if (state === 'done') return
    failure = failure ?? error
    state = 'done'
    cleanupSignal()
    disposeClient()
    wake()
  }

  host.signal.addEventListener('abort', onAbort, { once: true })

  client.on('changed', (message: string) => {
    const { result } = parseNlsMessage(message)
    if (result) tentative = result
    wake()
  })
  client.on('end', (message: string) => {
    const { result } = parseNlsMessage(message)
    const text = result.trim()
    if (text) sentences.push(text)
    tentative = ''
    wake()
  })
  client.on('failed', (message: string) => {
    failure = failure ?? explainTaskError(String(message))
    wake()
  })
  client.on('closed', () => {
    closed = true
    if (state === 'starting' || state === 'open') {
      failure = failure ?? new Error('阿里云语音识别连接意外关闭，请重试')
    }
    wake()
  })

  const waitFor = (
    predicate: () => boolean,
    timeoutMs: number,
    timeoutMessage: string
  ): Promise<void> => {
    if (predicate()) return Promise.resolve()
    if (host.signal.aborted) return Promise.reject(new Error('语音转写已取消'))
    return new Promise<void>((resolve, reject) => {
      let settled = false
      const done = (error?: Error): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        host.signal.removeEventListener('abort', onAbortWait)
        waiters.delete(check)
        if (error) reject(error)
        else resolve()
      }
      const check = (): void => {
        if (failure) {
          done(failure)
          return
        }
        if (predicate()) {
          done()
          return
        }
        if (host.signal.aborted) done(new Error('语音转写已取消'))
      }
      const onAbortWait = (): void => check()
      const timer = setTimeout(() => done(new Error(timeoutMessage)), timeoutMs)
      host.signal.addEventListener('abort', onAbortWait, { once: true })
      waiters.add(check)
      check()
    })
  }

  // 建立 WebSocket 并等 TranscriptionStarted（SDK 的 start 在 started 事件时 resolve）
  const params = buildStartParams(settings, options, client.defaultStartParams())
  try {
    await Promise.race([
      client.start(params, true, PING_INTERVAL_MS).then(() => {
        started = true
        wake()
      }),
      waitFor(
        () => started || failure !== null,
        START_TIMEOUT_MS,
        '连接阿里云语音识别超时，请检查网络后重试'
      )
    ])
    if (!started) throw failure ?? new Error('阿里云语音识别未能开始识别')
  } catch (error) {
    const wrapped = failure ?? (error instanceof Error ? error : wrapNetworkError(error, host, '连接阿里云语音识别'))
    failure = failure ?? wrapped
    state = 'done'
    cleanupSignal()
    disposeClient()
    wake()
    throw wrapped
  }
  state = 'open'

  const feed = async (pcm: Float32Array): Promise<SpeechInterim | null> => {
    if (failure) throw failure
    if (state !== 'open') return null
    if (pcm.length === 0) return null
    let ok = false
    try {
      ok = client.sendAudio(pcmToInt16LE(pcm))
    } catch (error) {
      throw wrapNetworkError(error, host, '发送音频到阿里云语音识别')
    }
    if (!ok) throw failure ?? new Error('阿里云语音识别连接已关闭，无法发送音频')
    if (!settings.intermediate) return null
    const committed = sentences.join('')
    if (!committed && !tentative) return null
    return { committed, tentative }
  }

  const finish = async (_audio: SpeechAudio): Promise<string> => {
    if (state === 'done') {
      if (failure) throw failure
      return sentences.join('')
    }
    if (state === 'finishing') return sentences.join('')
    if (failure) {
      state = 'done'
      cleanupSignal()
      disposeClient()
      throw failure
    }
    state = 'finishing'

    // SDK 的 close() 在 TranscriptionCompleted 时 resolve；TaskFailed 时 reject。
    // 但它不处理「连接直接断掉」——那条路径只发 closed 事件，close() 会一直挂着，
    // 所以这里再套一层 completed / failure / closed / 超时守卫。
    const closePromise = client.close().then(
      () => {
        completed = true
        wake()
      },
      (error: unknown) => {
        failure = failure ?? explainTaskError(String(error))
        wake()
      }
    )
    try {
      await Promise.race([
        closePromise,
        waitFor(
          () => completed || failure !== null || closed,
          CLOSE_TIMEOUT_MS,
          '等待阿里云返回识别结果超时'
        )
      ])
      if (!completed) {
        throw failure ?? new Error('阿里云语音识别连接已关闭，未能拿到最终结果')
      }
    } catch (error) {
      const wrapped = failure ?? (error instanceof Error ? error : new Error(String(error)))
      failure = failure ?? wrapped
      state = 'done'
      cleanupSignal()
      disposeClient()
      wake()
      throw wrapped
    }
    state = 'done'
    cleanupSignal()
    disposeClient()
    return sentences.join('')
  }

  const cancel = async (): Promise<void> => {
    abortSession(new Error('语音转写已取消'))
  }

  return {
    streaming: settings.intermediate,
    feed,
    finish,
    cancel
  }
}

/** 设置页「测试连接」：验证 Token（或 AccessKey 换 Token）+ Appkey + 网关能否正常建连收尾 */
async function testConnection(settings: AliyunSettings, host: SpeechHostContext): Promise<string> {
  // AccessKey 模式强制刷新一次 Token：确认 AccessKey 本身有效（而不是命中旧缓存）
  if (!settings.token) await getToken(settings, host, true)
  const probeSettings: AliyunSettings = {
    ...settings,
    intermediate: false,
    punctuation: false,
    itn: false
  }
  const session = await openSession(probeSettings, { sampleRate: 16000 }, host)
  try {
    // 0.5 秒静音：验证能正常开会话并收尾，不产生真实识别内容
    const silence = new Float32Array(8000)
    for (let offset = 0; offset < silence.length; offset += 2000) {
      await session.feed(silence.subarray(offset, offset + 2000))
    }
    const result = await session.finish({ pcm: silence, durationSec: 0.5 })
    host.log('info', `阿里云语音识别连接测试通过（识别结果长度 ${result.length}）`)
    return '连接成功，凭据有效'
  } catch (error) {
    await session.cancel()
    throw error
  }
}

export default {
  name: '阿里云语音识别',

  /** 顶层不声明依赖：设置项声明与 provider 注册各用 `ctx.inject` 声明所需服务 */
  inject: [],

  apply(ctx: PluginCtx, config?: AliyunConfig) {
    if (ctx.has?.('i18n')) ctx.i18n?.provide(messages)
    const tr: Tr = ctx.has?.('i18n') ? (k, v) => ctx.i18n!.t(k, v) : fallbackTr
    const settings = readSettings(config)
    const missing = missingReason(settings, tr)


    ctx.inject(['speech'], (c) => {
      c.speech.register({
        id: 'aliyun',
        name: tr('provider.name'),
        description: tr('provider.description'),
        capabilities: {
          streaming: true,
          languages: 'auto',
          maxDurationSec: 300,
          hints: false
        },
        configured: missing === null,
        ...(missing ? { missingReason: missing } : {}),
        async test(host) {
          await testConnection(settings, host)
          return tr('test.ok')
        },
        async open(options, host) {
          const session = await openSession(settings, options, host)
          return {
            streaming: session.streaming,
            feed: session.feed,
            finish: session.finish,
            cancel: session.cancel
          }
        }
      })
    })
  }
}

/** 纯函数暴露给测试：设置解析 / POP 签名 / 错误翻译 / PCM 转换不依赖宿主即可验证 */
export const __internals = {
  readSettings,
  missingReason,
  percentEncode,
  canonicalize,
  signTokenRequest,
  explainTokenError,
  parseNlsMessage,
  explainTaskError,
  pcmToInt16LE,
  buildStartParams
}
