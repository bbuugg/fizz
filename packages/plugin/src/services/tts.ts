/**
 * 语音合成服务注册表：`ctx.tts` 的实体。**插件往宿主注入语音合成适配器的唯一入口。**
 *
 * 与 `ctx.speech`（语音识别）同一套多适配器结构：插件在 `apply(ctx, config)` 里注册一个
 * provider：
 *
 * ```ts
 * ctx.tts.register({
 *   id: 'edge',                    // 插件内唯一；宿主拼成 plugin:<pluginId>:edge
 *   name: 'Edge TTS',
 *   capabilities: { streaming: false, formats: ['mp3'], languages: 'auto', maxTextChars: 5000 },
 *   async synthesize(options, host) {
 *     // …调用厂商接口，返回 base64 音频
 *     return { base64, mime: 'audio/mpeg', format: 'mp3' }
 *   },
 * })
 * ```
 *
 * ## 生命周期
 *
 * - 注册随插件 fiber 回收（`fork.dispose()` 自动摘除）；插件停用 / 改配置 → 宿主重建运行时，
 *   注册表随之刷新，旧 provider 名下进行中的合成会被宿主取消；
 * - **只收集全局插件**（用户级）：语音合成服务是全局的；
 * - 适配器里的 `config` 由宿主在挂载时注入（设置页的值，密钥项已解密）；插件不要自己读环境变量；
 * - provider 的可用性若会随插件自己管理的状态变化，变化后调 `ctx.tts.refresh()` 让宿主重建清单。
 *
 * ## 协议归宿主
 *
 * 插件只实现「拿到文本 → 调厂商 → 返回音频」：HTTP 路由、请求校验、文本长度上限、超时、
 * 取消信号、base64 传输都由宿主负责。
 */
import { Service } from '../service'
import type { Context } from '../context'
import type { Dispose } from '../types'

/** 合成服务能力声明（设置页展示、宿主校验依据） */
export interface TtsCapabilities {
  /** 是否支持流式返回音频（当前宿主按整段合成） */
  streaming?: boolean
  /** 支持的输出格式（小写扩展名，如 `mp3` / `wav`） */
  formats?: readonly string[]
  /** 支持的语言代码；`'auto'` = 不限制 / 适配器自行判定 */
  languages?: readonly string[] | 'auto'
  /** 单次合成文本上限（字符）；缺省按宿主全局上限 */
  maxTextChars?: number
}

/** 一次合成的可选项 */
export interface TtsSynthesizeOptions {
  /** 要合成的文本（非空；长度由宿主按 maxTextChars 硬拦） */
  text: string
  /** 音色（缺省由 provider 用自己的默认值） */
  voice?: string
  /** 语言偏好（`zh` / `en` / `auto` …；provider 自行映射） */
  language?: string
  /** 语速百分比（-100..200，0 = 默认） */
  rate?: number
  /** 音调 Hz（-100..100，0 = 默认） */
  pitch?: number
  /** 音量百分比（-100..100，0 = 默认） */
  volume?: number
  /** 期望输出格式；不支持时 provider 回落到自己的默认格式 */
  format?: string
}

/** 合成好的音频（base64，便于跨进程 IPC 与 JSON 传输） */
export interface TtsSynthesizedAudio {
  /** base64 编码的音频字节 */
  base64: string
  /** 音频 MIME（如 `audio/mpeg`） */
  mime: string
  /** 输出格式（小写扩展名，如 `mp3`）；缺省由宿主按 mime 推断 */
  format?: string
}

/** 宿主提供给适配器的运行环境 */
export interface TtsHostContext {
  /** 取消信号：请求断开 / 用户取消 / 宿主超时都会 abort */
  signal: AbortSignal
  /** 插件日志（接应用日志；不要用 console） */
  log(level: 'info' | 'warn' | 'error', message: string): void
}

/** 插件注册的一个语音合成服务 */
export interface TtsProviderRegistration {
  /** 插件内唯一 id（`[A-Za-z0-9][A-Za-z0-9._-]*`，最长 64） */
  id: string
  /** 展示名（设置页 / 报错里出现） */
  name: string
  description?: string
  capabilities?: TtsCapabilities
  /** 配置是否齐备；缺密钥等为 false（默认 true） */
  configured?: boolean
  /** `configured=false` 时的原因（给人看） */
  missingReason?: string
  /** 设置页 / 插件配置页「测试连接」：成功返回可选提示文案，抛错 = 失败 */
  test?(host: TtsHostContext): Promise<string | void> | string | void
  /** 合成一段语音 */
  synthesize(
    options: TtsSynthesizeOptions,
    host: TtsHostContext
  ): Promise<TtsSynthesizedAudio> | TtsSynthesizedAudio
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export class TtsService extends Service {
  private readonly _byId = new Map<string, TtsProviderRegistration>()

  constructor(ctx: Context, private readonly onChange?: () => void) {
    super(ctx)
  }

  get name(): string {
    return 'tts'
  }

  /** provider 可用性变了（如本地模型下载完成）→ 请宿主重建 provider 清单 */
  refresh(): void {
    this.onChange?.()
  }

  /**
   * 注册一个语音合成服务；返回的 disposer 随插件 fiber 卸载自动回收。
   *
   * 同 id 重复注册保留先注册的并告警（不抛错，与 `SpeechService.register` 同一取舍）。
   */
  register(input: TtsProviderRegistration): Dispose {
    const id = typeof input?.id === 'string' ? input.id.trim() : ''
    if (!ID_RE.test(id)) {
      throw new Error(
        `ctx.tts.register：id 非法「${String(input?.id ?? '')}」（要匹配 [A-Za-z0-9][A-Za-z0-9._-]*，最长 64）`
      )
    }
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) throw new Error(`ctx.tts.register：provider「${id}」缺少 name`)
    if (typeof input.synthesize !== 'function') {
      throw new Error(`ctx.tts.register：provider「${id}」缺少 synthesize(options, host) 实现`)
    }
    if (input.test !== undefined && typeof input.test !== 'function') {
      throw new Error(`ctx.tts.register：provider「${id}」的 test 必须是函数`)
    }
    const existing = this._byId.get(id)
    if (existing) {
      this.ctx.logger.warn(`[tts] provider id 冲突：「${id}」已注册，忽略这次重复注册`)
      return () => {}
    }
    const registration: TtsProviderRegistration = {
      ...input,
      id,
      name,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      ...(input.missingReason?.trim() ? { missingReason: input.missingReason.trim() } : {})
    }
    this._byId.set(id, registration)
    return this.bind(() => {
      if (this._byId.get(id) === registration) this._byId.delete(id)
    })
  }

  /** 当前注册的 provider（注册顺序） */
  list(): TtsProviderRegistration[] {
    return [...this._byId.values()]
  }

  /** 按插件内 id 取一个（排障 / 测试用） */
  get(id: string): TtsProviderRegistration | undefined {
    return this._byId.get(id)
  }
}
