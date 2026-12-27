type Tr = (key: string, vars?: Record<string, string | number>) => string
const fallbackTr: Tr = (key, vars) => {
  const template = messages.zh[key as keyof typeof messages.zh] ?? key
  return vars ? template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : template
}
import { messages } from '../locales'
/**
 * 内置插件：腾讯云语音识别（一句话识别 `SentenceRecognition`）。
 *
 * 这是「服务端语音识别适配器」的第一个厂商实现：插件通过 `ctx.speech.register()` 往宿主
 * 注入一个 provider，客户端采到的 16kHz 单声道 PCM 经 WS `/api/speech/stream` 交给这里，
 * 这里用**腾讯云官方 Node SDK**（`tencentcloud-sdk-nodejs-asr`）完成识别并返回文本。
 *
 * ## 为什么用一句话识别而不是实时语音识别
 *
 * - 一句话识别是**同步 HTTP 接口**，官方 SDK 直接提供 `SentenceRecognition`，与宿主
 *   「收完整段音频 → `finish(audio)` 拿文本」的适配器契约天然吻合（`streaming: false`）；
 * - 实时语音识别要自己拼 WS 握手签名、维护分片与状态机，适合以后单独做一个流式 provider；
 * - 一句话识别单次上限 60 秒 / 3MB（Base64 后），宿主按 `capabilities.maxDurationSec`
 *   在客户端与 WS 两端都做了硬拦。
 *
 * ## 配置从哪来
 *
 * 全部走设置页（`plugin.json` 静态 `settings` 声明，宿主保存并作为 `apply(ctx, config)` 的第二个参数
 * 传进来），**不读环境变量** —— 同一份设置在桌面端 / 容器 / 无界面部署都是同一个真源。
 * SecretId / SecretKey 是密钥项（落盘加密、不下发浏览器）。
 *
 * ## 依赖
 *
 * `tencentcloud-sdk-nodejs-asr` 是插件自己的依赖，写在插件根 `package.json` 的 `dependencies` 里，
 * 用户在面板里手动安装本插件时，由服务端装进用户级插件目录下本插件的 `node_modules`
 * （非扁平 npm），jiti 从插件文件往上找即可解析；宿主
 * （server / desktop）不替插件背这个依赖。
 */
import { asr } from 'tencentcloud-sdk-nodejs-asr'

const ENDPOINT = 'asr.tencentcloudapi.com'
/** 单次请求超时（秒）：SDK 的 reqTimeout 单位是秒 */
const REQ_TIMEOUT_SEC = 30
/** 一句话识别音频上限（Base64 后 3MB；原始音频更小，这里按 Base64 后判断） */
const MAX_BASE64_BYTES = 3 * 1024 * 1024
/** 临时热词表上限：128 个，单个词 ≤ 30 字符 */
const MAX_HOTWORDS = 128
const MAX_HOTWORD_CHARS = 30
const HOTWORD_WEIGHT = 10

/** 语言偏好 → 腾讯云引擎（插件设置里显式选了 engine 时以设置为准） */
const LANGUAGE_ENGINE: Record<string, string> = {
  zh: '16k_zh',
  en: '16k_en',
  yue: '16k_yue',
  ja: '16k_ja',
  ko: '16k_ko'
}
const DEFAULT_ENGINE = '16k_zh'

interface TencentConfig {
  secretId?: string
  secretKey?: string
  region?: string
  engine?: string
  hotwords?: string
  hotwordId?: string
  customizationId?: string
  filterDirty?: string | number
  filterModal?: string | number
  filterPunc?: string | number
  convertNumMode?: string | number
}

interface TencentSettings {
  secretId: string
  secretKey: string
  region: string
  engine: string
  hotwords: string[]
  hotwordId: string
  customizationId: string
  filterDirty: number
  filterModal: number
  filterPunc: number
  convertNumMode: number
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
        feed?(pcm: Float32Array): Promise<SpeechInterim | null> | SpeechInterim | null
        finish(audio: SpeechAudio): Promise<string> | string
        cancel?(): Promise<void> | void
      }>
    }): unknown
  }
}

function pick(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function intEnum(value: unknown, allowed: number[], fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  return allowed.includes(n) ? n : fallback
}

/** 临时热词：支持中英文逗号、顿号、换行分隔；去掉 `|` / `,`（它们是腾讯云热词表的分隔符） */
function parseHotwords(raw: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of raw.split(/[,，、\n\r]+/)) {
    // 词里不能带 `|` 和 `,`，否则拼出来的 `热词|权重,热词|权重` 会被截断错位
    const word = part.replace(/[|,]/g, '').trim().slice(0, MAX_HOTWORD_CHARS)
    if (!word || seen.has(word)) continue
    seen.add(word)
    out.push(word)
    if (out.length >= MAX_HOTWORDS) break
  }
  return out
}

function readSettings(config?: TencentConfig): TencentSettings {
  return {
    secretId: pick(config?.secretId),
    secretKey: pick(config?.secretKey),
    region: pick(config?.region) || 'ap-shanghai',
    engine: pick(config?.engine) || 'auto',
    hotwords: parseHotwords(pick(config?.hotwords)),
    hotwordId: pick(config?.hotwordId),
    customizationId: pick(config?.customizationId),
    filterDirty: intEnum(config?.filterDirty, [0, 1, 2], 0),
    filterModal: intEnum(config?.filterModal, [0, 1, 2], 0),
    filterPunc: intEnum(config?.filterPunc, [0, 1, 2], 0),
    convertNumMode: intEnum(config?.convertNumMode, [0, 1], 1)
  }
}

function missingReason(settings: TencentSettings, tr: Tr): string | null {
  const missing: string[] = []
  if (!settings.secretId) missing.push('SecretId')
  if (!settings.secretKey) missing.push('SecretKey')
  return missing.length ? tr('missing.fields', { fields: missing.join(tr('missing.join')) }) : null
}

/** 腾讯云错误码 → 人话（认不出的保留原码 + 原文） */
function explainError(error: unknown): Error {
  const err = error as { code?: string; message?: string; requestId?: string } | null
  const code = typeof err?.code === 'string' ? err.code : ''
  const raw = typeof err?.message === 'string' && err.message ? err.message : String(error)
  const hints: Record<string, string> = {
    'AuthFailure.SecretIdNotFound': 'SecretId 不存在，请检查是否填错或已被删除',
    'AuthFailure.InvalidSecretId': 'SecretId 格式非法（不是云 API 密钥）',
    'AuthFailure.SignatureFailure': 'SecretKey 不正确（签名校验失败），请重新复制完整的 SecretKey',
    'FailedOperation.UserNotRegistered': '当前账号还没开通「语音识别」服务，请先在腾讯云控制台开通一句话识别',
    'FailedOperation.ServiceIsolate': '腾讯云账号欠费被停用，请充值后重试',
    'FailedOperation.UserHasNoFreeAmount': '语音识别免费额度已用完或账号欠费，请检查计费状态',
    'FailedOperation.NoFreeAmount': '语音识别免费额度已用完或账号欠费，请检查计费状态',
    'InvalidParameterValue.ErrorVoicedataTooLong': '音频超过一句话识别的时长上限（60 秒）',
    'InvalidParameterValue.ErrorVoicedataTooShort': '音频太短，没有识别到有效内容',
    'InvalidParameterValue.InvalidAudioData': '音频数据无法解析，请重试',
    'RequestLimitExceeded': '请求过于频繁（触发腾讯云限流），请稍后再试',
    'LimitExceeded': '请求过于频繁（触发腾讯云限流），请稍后再试'
  }
  const hint = hints[code]
  if (hint) {
    const detail = raw && raw !== hint ? `（${raw}${err?.requestId ? ` · RequestId ${err.requestId}` : ''}）` : ''
    const wrapped = new Error(`${hint}${detail}`) as Error & { code?: string }
    wrapped.code = code
    return wrapped
  }
  const wrapped = new Error(code ? `${code}：${raw}` : raw) as Error & { code?: string }
  if (code) wrapped.code = code
  return wrapped
}

/** 等一个 Promise，但 host.signal 一 abort 就立刻拒绝（SDK 本身不吃 AbortSignal） */
function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('语音转写已取消'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Error('语音转写已取消'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    )
  })
}

/** 建一个 SDK 客户端（每次现建：设置值 / region 改了立刻生效，客户端本身很轻） */
function createClient(settings: TencentSettings) {
  const Client = asr.v20190614.Client
  return new Client({
    credential: { secretId: settings.secretId, secretKey: settings.secretKey },
    region: settings.region,
    profile: {
      httpProfile: { endpoint: ENDPOINT, reqTimeout: REQ_TIMEOUT_SEC }
    }
  })
}

/** 本次转写用哪个引擎：显式设置优先，否则按语言偏好映射，认不出回落中文通用 */
function resolveEngine(settings: TencentSettings, language?: string): string {
  if (settings.engine && settings.engine !== 'auto') return settings.engine
  const key = (language ?? '').trim().toLowerCase()
  return LANGUAGE_ENGINE[key] ?? DEFAULT_ENGINE
}

/** 把整段 PCM 编成 WAV 并调腾讯云一句话识别 */
async function recognize(
  settings: TencentSettings,
  options: SpeechOpenOptions,
  audio: SpeechAudio,
  host: SpeechHostContext
): Promise<string> {
  const wav = host.audio.encodeWav(audio.pcm, { sampleRate: options.sampleRate })
  const base64Len = Math.ceil(wav.byteLength / 3) * 4
  if (base64Len > MAX_BASE64_BYTES) {
    throw new Error('音频超过腾讯云一句话识别的文件上限（Base64 后 3MB），请缩短录音')
  }

  // 热词 = 插件设置里的固定热词 + 本次会话的 hints（客户端词表提示）
  const words: string[] = []
  const seen = new Set<string>()
  for (const candidate of [...settings.hotwords, ...(options.hints ?? [])]) {
    const word = String(candidate).replace(/[|,]/g, '').trim().slice(0, MAX_HOTWORD_CHARS)
    if (!word || seen.has(word)) continue
    seen.add(word)
    words.push(word)
    if (words.length >= MAX_HOTWORDS) break
  }

  const engine = resolveEngine(settings, options.language)
  const data = Buffer.from(wav).toString('base64')
  const request: Record<string, unknown> = {
    EngSerViceType: engine,
    SourceType: 1,
    VoiceFormat: 'wav',
    Data: data,
    DataLen: wav.byteLength,
    FilterDirty: settings.filterDirty,
    FilterModal: settings.filterModal,
    FilterPunc: settings.filterPunc,
    ConvertNumMode: settings.convertNumMode
  }
  if (words.length) {
    request.HotwordList = words.map((word) => `${word}|${HOTWORD_WEIGHT}`).join(',')
  }
  if (settings.hotwordId) request.HotwordId = settings.hotwordId
  if (settings.customizationId) request.CustomizationId = settings.customizationId

  host.log(
    'info',
    `腾讯云一句话识别：engine=${engine} duration=${audio.durationSec.toFixed(2)}s bytes=${wav.byteLength}` +
      `${words.length ? ` hotwords=${words.length}` : ''}`
  )

  try {
    const client = createClient(settings)
    const response = await withAbort(
      client.SentenceRecognition(request as Parameters<typeof client.SentenceRecognition>[0]),
      host.signal
    )
    return typeof response?.Result === 'string' ? response.Result.trim() : ''
  } catch (error) {
    throw explainError(error)
  }
}

export default {
  name: '腾讯云语音识别',

  /** 顶层不声明依赖：设置项声明与 provider 注册各用 `ctx.inject` 声明所需服务 */
  inject: [],

  apply(ctx: PluginCtx, config?: TencentConfig) {
    if (ctx.has?.('i18n')) ctx.i18n?.provide(messages)
    const tr: Tr = ctx.has?.('i18n') ? (k, v) => ctx.i18n!.t(k, v) : fallbackTr
    const settings = readSettings(config)
    const missing = missingReason(settings, tr)


    ctx.inject(['speech'], (c) => {
      c.speech.register({
        id: 'tencent',
        name: tr('provider.name'),
        description: tr('provider.description'),
        capabilities: {
          streaming: false,
          languages: ['zh', 'en', 'yue', 'ja', 'ko'],
          maxDurationSec: 60,
          hints: true
        },
        configured: missing === null,
        ...(missing ? { missingReason: missing } : {}),
        async test(host) {
          // 1 秒静音 WAV：只验证凭据 / 服务是否开通，不产生真实识别内容
          const result = await recognize(
            settings,
            { sampleRate: 16000 },
            { pcm: new Float32Array(16000), durationSec: 1 },
            host
          )
          host.log('info', `腾讯云连接测试通过（识别结果长度 ${result.length}）`)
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

/** 纯函数暴露给测试：热词解析 / 引擎映射 / 错误翻译不依赖宿主即可验证 */
export const __internals = {
  parseHotwords,
  readSettings,
  missingReason,
  resolveEngine,
  explainError
}
