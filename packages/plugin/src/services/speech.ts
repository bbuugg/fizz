/**
 * 语音识别服务注册表：`ctx.speech` 的实体。**插件往宿主注入语音识别适配器的唯一入口。**
 *
 * 宿主不再内置任何本地语音模型：语音输入 = 客户端适配器层（浏览器识别 / 服务端通用适配器）
 * + 服务端插件适配器。插件在 `apply(ctx, config)` 里注册一个 provider：
 *
 * ```ts
 * ctx.speech.register({
 *   id: 'tencent',                 // 插件内唯一；宿主拼成 plugin:<pluginId>:tencent
 *   name: '腾讯云语音识别',
 *   capabilities: { streaming: false, languages: ['zh', 'en'], maxDurationSec: 60, hints: true },
 *   configured: Boolean(config?.secretId && config?.secretKey),
 *   missingReason: '请先填写 SecretId 和 SecretKey',
 *   async open(options, host) {
 *     return {
 *       streaming: false,
 *       async finish(audio) {
 *         const wav = host.audio.encodeWav(audio.pcm)
 *         // …调用厂商接口，返回识别文本
 *       },
 *     }
 *   },
 * })
 * ```
 *
 * ## 生命周期
 *
 * - 注册随插件 fiber 回收（`fork.dispose()` 自动摘除）；插件停用 / 改配置 → 宿主重建运行时，
 *   注册表随之刷新，旧 provider 名下进行中的会话会被宿主取消；
 * - **只收集全局插件**（用户级）：语音识别服务是全局的，项目级插件注册的 provider
 *   不会出现在设置页 / 不会参与转写（与 `ctx.models` 同一口径）；
 * - 适配器里的 `config` 由宿主在挂载时注入（设置页的值，密钥项已解密）；插件不要自己读环境变量；
 * - provider 的**可用性**若会随插件自己管理的状态变化（如按需下载的本地模型），
 *   变化后调 `ctx.speech.refresh()` 让宿主重建清单 —— 指纹里只有源码与设置值。
 *
 * ## 音频与协议归宿主
 *
 * 插件只实现「拿到音频 → 调厂商 → 返回文本」：WS 帧协议、分片上限、空闲超时、并发、
 * 取消信号、WAV 编码都由宿主负责。适配器可以在 `feed` 里返回中间结果（流式厂商），
 * 非流式厂商什么都不用做，宿主会把整段音频累积好通过 `finish(audio)` 交进来。
 */
import { Service } from '../service'
import type { Context } from '../context'
import type { Dispose } from '../types'

/** 中间识别结果：`committed` 是稳定前缀，`tentative` 是还在变的尾巴 */
export interface SpeechInterim {
  committed: string
  tentative: string
}

/** 识别服务能力声明（设置页展示、宿主限长 / 调度依据） */
export interface SpeechCapabilities {
  /** 是否支持边说边出中间结果 */
  streaming?: boolean
  /** 支持的语言代码；`'auto'` = 不限制 / 适配器自行判定 */
  languages?: readonly string[] | 'auto'
  /** 单次转写音频时长上限（秒）；缺省按宿主的全局上限 */
  maxDurationSec?: number
  /** 是否支持热词 / 提示词（`open` 的 `options.hints`） */
  hints?: boolean
}

/** 一次转写的可选项（来自 WS `start` 帧） */
export interface SpeechOpenOptions {
  /** 语言偏好：`zh` / `en` / `auto` …（宿主已去掉空串） */
  language?: string
  /** 自定义词表 / 识别提示 */
  hints?: readonly string[]
  /** 音频采样率（固定 16000） */
  sampleRate: number
}

/** 累积好的整段音频（宿主在 `finish` 时交进来） */
export interface SpeechAudio {
  /** 16kHz 单声道 Float32 PCM */
  pcm: Float32Array
  /** 时长（秒） */
  durationSec: number
}

/** 宿主提供给适配器的运行环境 */
export interface SpeechHostContext {
  /** 取消信号：连接断开 / 用户取消 / 宿主超时都会 abort */
  signal: AbortSignal
  /** 插件日志（接应用日志；不要用 console） */
  log(level: 'info' | 'warn' | 'error', message: string): void
  audio: {
    /** Float32 PCM → 16-bit PCM WAV（默认 16k 单声道） */
    encodeWav(pcm: Float32Array, opts?: { sampleRate?: number }): Uint8Array
  }
}

/** 一次识别会话（适配器实现） */
export interface SpeechSession {
  /** 是否会在 `feed` 阶段产出中间结果（缺省 false） */
  streaming?: boolean
  /**
   * 收到一块 PCM（约 20ms）。流式适配器可在这里推进识别并返回中间结果；
   * 非流式适配器可以不实现 —— 宿主会把音频累积好，在 `finish` 时一次交进来。
   */
  feed?(pcm: Float32Array): Promise<SpeechInterim | null | undefined> | SpeechInterim | null | undefined
  /** 结束识别并返回最终文本（`audio` 是整段累积好的音频） */
  finish(audio: SpeechAudio): Promise<string> | string
  /** 取消：释放连接 / 计时器等资源（不返回文本） */
  cancel?(): Promise<void> | void
}

/** 插件注册的一个语音识别服务 */
export interface SpeechProviderRegistration {
  /** 插件内唯一 id（`[A-Za-z0-9][A-Za-z0-9._-]*`，最长 64） */
  id: string
  /** 展示名（设置页 / 报错里出现） */
  name: string
  description?: string
  capabilities?: SpeechCapabilities
  /** 配置是否齐备；缺密钥等为 false（默认 true） */
  configured?: boolean
  /** `configured=false` 时的原因（给人看） */
  missingReason?: string
  /** 设置页「测试连接」：成功返回可选提示文案，抛错 = 失败（错误原话展示给用户） */
  test?(host: SpeechHostContext): Promise<string | void> | string | void
  /** 开始一次识别 */
  open(options: SpeechOpenOptions, host: SpeechHostContext): Promise<SpeechSession> | SpeechSession
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export class SpeechService extends Service {
  private readonly _byId = new Map<string, SpeechProviderRegistration>()

  /**
   * @param onChange 宿主在长驻运行时上注入的「重建清单」回调；一次性收集 context
   *   （设置页 inspect / 快照收集）上不传 —— 那边本来就不需要刷新。
   */
  constructor(ctx: Context, private readonly onChange?: () => void) {
    super(ctx)
  }

  get name(): string {
    return 'speech'
  }

  /**
   * **provider 可用性变了**（例如本地模型刚下载完 / 被删除）：请宿主重建 provider 清单。
   *
   * 为什么需要它：`configured` / `missingReason` 是注册时的快照，宿主的清单按
   * 「插件源码 + 设置值」的指纹缓存。模型文件这类**插件自己管理**的状态变化不会改指纹，
   * 不主动通知的话，设置页会一直显示「未配置」直到用户重启。
   *
   * 宿主接线见 `plugin-runtime.ts`（接到 `invalidateSpeechProviders()`）；一次性 context
   * 上是空操作。插件**不要**在 apply 里调它（那会在收集阶段反复作废清单）。
   */
  refresh(): void {
    this.onChange?.()
  }

  /**
   * 注册一个语音识别服务；返回的 disposer 随插件 fiber 卸载自动回收。
   *
   * 同 id 重复注册保留先注册的并告警（不抛错 —— 一个插件写坏了不该让整个设置页 / 转写
   * 跟着炸，与 `ModelsService.register` 同一取舍）。
   */
  register(input: SpeechProviderRegistration): Dispose {
    const id = typeof input?.id === 'string' ? input.id.trim() : ''
    if (!ID_RE.test(id)) {
      throw new Error(
        `ctx.speech.register：id 非法「${String(input?.id ?? '')}」（要匹配 [A-Za-z0-9][A-Za-z0-9._-]*，最长 64）`
      )
    }
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) throw new Error(`ctx.speech.register：provider「${id}」缺少 name`)
    if (typeof input.open !== 'function') {
      throw new Error(`ctx.speech.register：provider「${id}」缺少 open(options, host) 实现`)
    }
    if (input.test !== undefined && typeof input.test !== 'function') {
      throw new Error(`ctx.speech.register：provider「${id}」的 test 必须是函数`)
    }
    const existing = this._byId.get(id)
    if (existing) {
      this.ctx.logger.warn(`[speech] provider id 冲突：「${id}」已注册，忽略这次重复注册`)
      return () => {}
    }
    const registration: SpeechProviderRegistration = {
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
  list(): SpeechProviderRegistration[] {
    return [...this._byId.values()]
  }

  /** 按插件内 id 取一个（排障 / 测试用） */
  get(id: string): SpeechProviderRegistration | undefined {
    return this._byId.get(id)
  }
}
