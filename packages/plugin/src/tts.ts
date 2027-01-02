/**
 * 语音合成（TTS）的跨端契约：provider 视图、合成请求 / 结果。
 *
 * 与 `speech.ts` 同一套多适配器思路：合成能力全部来自插件通过 `ctx.tts.register()` 注册的
 * provider，服务端按插件源码 / 设置值指纹缓存清单，渲染端只负责选用哪个 provider、发文本
 * 并播放返回的音频。本文件保持零 node 依赖，浏览器可安全 import。
 */

/** 插件注入的服务端 provider id 前缀：`plugin:<pluginId>:<插件内 id>` */
export const TTS_PROVIDER_PREFIX = 'plugin:'

/** 自动选择：优先已配置的服务端 provider，客户端可回落到浏览器语音 */
export const TTS_AUTO_PROVIDER_ID = 'auto'

/** 浏览器直接朗读（仅客户端解析，不能发送给服务端合成接口）。 */
export const TTS_BROWSER_PROVIDER_ID = 'browser'

/** 显式关闭语音输出 */
export const TTS_NONE_PROVIDER_ID = 'none'

/** 单次合成文本上限（字符） */
export const TTS_MAX_TEXT_CHARS = 5000

/** 拼一个插件 provider 的完整 id（服务端注册表与插件内部共用同一规则） */
export function pluginTtsProviderId(pluginId: string, localId: string): string {
  return `${TTS_PROVIDER_PREFIX}${pluginId}:${localId}`
}

/** 合成服务能力声明（设置页展示、服务端校验依据） */
export interface TtsProviderCapabilities {
  /** 是否支持流式返回音频（当前宿主按整段返回） */
  streaming: boolean
  /** 支持的输出格式（小写扩展名，如 `mp3` / `wav`） */
  formats: readonly string[]
  /** 支持的语言代码；`'auto'` = 由适配器自行判定 / 不限制 */
  languages: readonly string[] | 'auto'
  /** 单次合成文本上限（字符） */
  maxTextChars: number
}

type TtsSettingValue =
  | string
  | number
  | boolean
  | null
  | TtsSettingValue[]
  | { [key: string]: TtsSettingValue }

/** 插件声明的设置项（形状与 `SpeechProviderSetting` 一致，避免前端依赖 `@fizz/plugin`） */
export interface TtsProviderSetting {
  id: string
  title: string
  description?: string
  type:
    | 'boolean'
    | 'string'
    | 'number'
    | 'select'
    | 'multiselect'
    | 'range'
    | 'color'
    | 'path'
    | 'datetime'
    | 'json'
    | 'keyvalue'
    | 'action'
  default?: TtsSettingValue
  options?: { label: string; value: string }[]
  secret?: boolean
  placeholder?: string
  multiline?: boolean
  min?: number
  max?: number
  integer?: boolean
  step?: number
  pathKind?: 'file' | 'directory'
  action?: string
  actionLabel?: string
  dependsOn?: { id: string; equals?: TtsSettingValue }
  value?: TtsSettingValue
  hasValue?: boolean
}

/** 一个可用语音合成服务的视图（来自插件注册表） */
export interface TtsProviderInfo {
  /** 完整 id：`plugin:<pluginId>:<插件内 id>` */
  id: string
  name: string
  description?: string
  /** 提供它的插件 id / 展示名 */
  pluginId: string
  pluginName: string
  capabilities: TtsProviderCapabilities
  /** 配置是否齐备（缺密钥等为 false，此时不能用于合成） */
  configured: boolean
  /** `configured=false` 时的人话原因 */
  missingReason?: string
  /** 插件声明的设置项 + 当前值 */
  settings: TtsProviderSetting[]
}

/** `GET /api/tts/providers`：设置页与语音输出入口判断「能用哪个合成服务」的全部依据 */
export interface TtsProvidersResult {
  providers: TtsProviderInfo[]
  /** 当前选择：`auto` / `none` / 具体 provider id（可能指向已不可用的 provider） */
  activeId: string
  /** 扫描 / 挂载插件时的失败信息（不影响其它 provider） */
  errors: string[]
}

/** `POST /api/tts/synthesize` 的请求体 */
export interface TtsSynthesizeInput {
  /** 要合成的文本（非空，受 provider 的 maxTextChars 限制） */
  text: string
  /** 显式指定 provider；缺省按偏好 `fizz.agent.ttsProvider` / 第一个已配置的 provider */
  providerId?: string
  /** 覆盖插件默认音色 */
  voice?: string
  /** 语言偏好（provider 自行映射） */
  language?: string
  /** 语速百分比（-100..200，0 = 默认） */
  rate?: number
  /** 音调 Hz（-100..100，0 = 默认） */
  pitch?: number
  /** 音量百分比（-100..100，0 = 默认） */
  volume?: number
  /** 期望输出格式；provider 不支持时回落到默认格式 */
  format?: string
}

/** `POST /api/tts/synthesize` 的应答：整段音频以 base64 回传（与附件上传同一套 JSON 协议） */
export interface TtsSynthesizeResult {
  providerId: string
  providerName: string
  /** 音频 MIME（如 `audio/mpeg`） */
  mime: string
  /** 输出格式（小写扩展名，如 `mp3`） */
  format: string
  audioBase64: string
}

/** 拼一个语音合成 provider 的 REST 路径（与 `speechProviderPath` 同款） */
/** 拼一个语音合成 provider 的 REST 路径（与 `speechProviderPath` 同款） */
export function ttsProviderPath(id: string, suffix?: string): string {
  const base = `/api/tts/providers/${encodeURIComponent(id)}`;
  return suffix ? `${base}/${suffix}` : base;
}
