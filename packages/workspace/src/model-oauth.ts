/**
 * 模型配置的 OAuth 登录：厂商目录、凭据形状、登录会话状态与共享类型。
 *
 * 这里只放**零运行时依赖**的纯数据与校验 —— 服务端、agent 运行时和前端共用同一份口径。
 * 真正的 OAuth 流程由 Pi SDK 提供（`@fizz/agent` 的 model-oauth 模块），凭据加密后存进
 * `CoreData.modelOAuth`（SecretBox，绝不回传前端）。
 */
import type { AiProviderKind } from './model-settings'

/** 认证方式：缺省（老数据）按 API Key 处理 */
export type ModelAuthMode = 'apiKey' | 'oauth'

export interface ModelOAuthProviderInfo {
  /** Pi 内置 provider id（也是 OAuth 凭据的存储键） */
  id: string
  /** 展示名（中文为源，界面按语言翻译 / 回落） */
  label: string
  /** 该配置落在模型设置里的 kind（保持旧的展示 / 兼容字段合法） */
  kind: AiProviderKind
}

/**
 * 支持 OAuth 登录的内置厂商（Pi `builtinProviders()` 里带 `auth.oauth` 的那些）。
 *
 * 不收 `google-ai-ultra`（需要应用自己的 Google client，Pi 也未放进 builtin）和
 * `radius`（需要网关配置）；`openai` 的 ChatGPT 登录需要持久化设备 UUID，统一走
 * `openai-codex` 那套流程。
 */
export const MODEL_OAUTH_PROVIDERS: readonly ModelOAuthProviderInfo[] = [
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai-compatible' },
  { id: 'anthropic', label: 'Anthropic（Claude Pro/Max）', kind: 'anthropic' },
  { id: 'openai-codex', label: 'OpenAI（ChatGPT Plus/Pro）', kind: 'openai' },
  { id: 'github-copilot', label: 'GitHub Copilot', kind: 'openai-compatible' },
  { id: 'xai', label: 'xAI（Grok / X 订阅）', kind: 'openai-compatible' },
  { id: 'kimi-coding', label: 'Kimi Code', kind: 'openai-compatible' },
  { id: 'meta', label: 'Meta Muse', kind: 'openai-compatible' }
]

export function findModelOAuthProvider(id: string | undefined): ModelOAuthProviderInfo | undefined {
  if (!id) return undefined
  return MODEL_OAUTH_PROVIDERS.find((provider) => provider.id === id)
}

export function isModelOAuthProvider(id: string | undefined): boolean {
  return Boolean(findModelOAuthProvider(id))
}

/** 落盘的 OAuth 凭据（JSON 明文形状；写盘时整份加密） */
export interface ModelOAuthCredential {
  type: 'oauth'
  access: string
  refresh: string
  /** 毫秒时间戳；OpenRouter 的永久 key 用 Number.MAX_SAFE_INTEGER */
  expires: number
  [key: string]: unknown
}

/**
 * 领域层暴露给运行时的凭据读写口（Pi `CredentialStore` 的子集，只服务 OAuth）。
 *
 * `modify` 与 Pi 同语义：回调返回 `undefined` = 保持原值不变（删除走 `delete`）。
 */
export interface ModelOAuthCredentialStore {
  read(providerId: string): Promise<ModelOAuthCredential | undefined>
  modify(
    providerId: string,
    update: (current: ModelOAuthCredential | undefined) => Promise<ModelOAuthCredential | undefined>
  ): Promise<ModelOAuthCredential | undefined>
  delete(providerId: string): Promise<void>
  list(): Promise<ReadonlyArray<{ providerId: string; type: 'oauth' }>>
}

/** 从磁盘 / 流程结果收敛一份凭据；形状不合法返回 undefined（不抛错，读盘路径要稳定） */
export function normalizeModelOAuthCredential(raw: unknown): ModelOAuthCredential | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const value = raw as Record<string, unknown>
  if (value.type !== 'oauth') return undefined
  if (typeof value.access !== 'string' || !value.access) return undefined
  if (typeof value.refresh !== 'string') return undefined
  if (typeof value.expires !== 'number' || !Number.isFinite(value.expires)) return undefined
  const extra: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === 'type' || key === 'access' || key === 'refresh' || key === 'expires') continue
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || item === null) {
      extra[key] = item
    } else if (Array.isArray(item) && item.every((entry) => typeof entry === 'string' || typeof entry === 'number')) {
      extra[key] = [...item]
    }
  }
  return {
    ...extra,
    type: 'oauth',
    access: value.access,
    refresh: value.refresh,
    expires: value.expires
  }
}

/** 某个厂商在当前服务端的登录状态（设置页展示用，不含任何凭据） */
export interface ModelOAuthProviderStatus extends ModelOAuthProviderInfo {
  signedIn: boolean
}

export interface ModelOAuthPromptOption {
  id: string
  label: string
  description?: string
}

export interface ModelOAuthPrompt {
  type: 'text' | 'secret' | 'select' | 'manual_code'
  message: string
  placeholder?: string
  options?: ModelOAuthPromptOption[]
  default?: string
}

export interface ModelOAuthDeviceCode {
  userCode: string
  verificationUri: string
  intervalSeconds?: number
  expiresInSeconds?: number
}

export interface ModelOAuthLoginState {
  id: string
  providerId: string
  status: 'pending' | 'success' | 'error' | 'cancelled'
  authUrl?: string
  instructions?: string
  deviceCode?: ModelOAuthDeviceCode
  prompt?: ModelOAuthPrompt
  /** 流程最近一条状态文字（progress / info） */
  message?: string
  error?: string
}

export interface ModelOAuthStartInput {
  providerId: string
}

export interface ModelOAuthRespondInput {
  id: string
  value: string
}

export interface ModelOAuthLogoutInput {
  providerId: string
}
