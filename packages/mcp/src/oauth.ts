/**
 * MCP OAuth 客户端：把 SDK 的 `OAuthClientProvider` 与授权流程包成可直接用的函数。
 *
 * 本包不碰存储（不读盘、不依赖 workspace）：token、client 注册信息、PKCE verifier、
 * discovery 状态全部经调用方传入的 `McpOAuthStorage` 读写；服务端实现用 SecretBox 加密落盘。
 *
 * 交互式流程（`interactive: true`）只在设置页发起授权 / 回调换 token 时使用；
 * 运行中连接（对话轮、工具探测）传 `interactive: false`：有 token 就正常走，没有或刷新失败
 * 直接抛 {@link McpOAuthRequiredError}，绝不自动注册客户端或生成授权链接。
 */
import {
  auth as runAuth,
  type OAuthClientProvider,
  type OAuthDiscoveryState
} from '@modelcontextprotocol/sdk/client/auth.js'
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens
} from '@modelcontextprotocol/sdk/shared/auth.js'

export type McpOAuthProvider = OAuthClientProvider

export type McpOAuthInvalidateScope = 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'

/** 需要用户到设置页完成 OAuth 授权（缺 token / 刷新失败 / 运行中拒绝新授权） */
export class McpOAuthRequiredError extends Error {
  constructor(message = '需要 OAuth 授权：请到 设置 → MCP 点击「去授权」完成后再试。') {
    super(message)
    this.name = 'McpOAuthRequiredError'
  }
}

/** 服务端实现的持久化口子；读写都可同步或异步 */
export interface McpOAuthStorage {
  clientInformation(): OAuthClientInformationMixed | undefined | Promise<OAuthClientInformationMixed | undefined>
  saveClientInformation(clientInformation: OAuthClientInformationMixed): void | Promise<void>
  tokens(): OAuthTokens | undefined | Promise<OAuthTokens | undefined>
  saveTokens(tokens: OAuthTokens): void | Promise<void>
  codeVerifier(): string | undefined | Promise<string | undefined>
  saveCodeVerifier(codeVerifier: string): void | Promise<void>
  discoveryState?(): OAuthDiscoveryState | undefined | Promise<OAuthDiscoveryState | undefined>
  saveDiscoveryState?(state: OAuthDiscoveryState): void | Promise<void>
  invalidateCredentials?(scope: McpOAuthInvalidateScope): void | Promise<void>
}

export interface McpOAuthProviderOptions {
  storage: McpOAuthStorage
  redirectUrl: string
  /** 交互式授权流程才允许保存 verifier / 生成授权链接；运行中连接传 false */
  interactive: boolean
  state?: string
  scope?: string
  clientName?: string
  /** 交互式流程收到 SDK 生成的授权链接（拿到它后由调用方返回给前端打开浏览器） */
  onAuthorizationUrl?: (url: URL) => void | Promise<void>
  /** 运行中连接需要用户重新授权时回调（服务端用来标记 needsReauth） */
  onAuthRequired?: () => void
}

function clientMetadataOf(options: McpOAuthProviderOptions): OAuthClientMetadata {
  return {
    redirect_uris: [options.redirectUrl],
    client_name: options.clientName ?? 'Fizz',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(options.scope ? { scope: options.scope } : {})
  }
}

export function createMcpOAuthProvider(options: McpOAuthProviderOptions): OAuthClientProvider {
  const metadata = clientMetadataOf(options)
  const requireInteractive = (): void => {
    if (options.interactive) return
    options.onAuthRequired?.()
    throw new McpOAuthRequiredError()
  }
  return {
    get redirectUrl() {
      return options.redirectUrl
    },
    get clientMetadata() {
      return metadata
    },
    ...(options.state !== undefined ? { state: () => options.state as string } : {}),
    clientInformation: () => options.storage.clientInformation(),
    saveClientInformation: async (info) => {
      requireInteractive()
      await options.storage.saveClientInformation(info)
    },
    tokens: async () => {
      const tokens = await options.storage.tokens()
      if (!options.interactive && !tokens) {
        options.onAuthRequired?.()
        throw new McpOAuthRequiredError()
      }
      return tokens
    },
    saveTokens: (tokens) => options.storage.saveTokens(tokens),
    codeVerifier: async () => {
      const verifier = await options.storage.codeVerifier()
      if (!verifier) {
        if (!options.interactive) options.onAuthRequired?.()
        throw new McpOAuthRequiredError()
      }
      return verifier
    },
    saveCodeVerifier: async (verifier) => {
      requireInteractive()
      await options.storage.saveCodeVerifier(verifier)
    },
    redirectToAuthorization: async (url) => {
      requireInteractive()
      if (!options.onAuthorizationUrl) throw new Error('未配置授权链接回调')
      await options.onAuthorizationUrl(url)
    },
    ...(options.storage.discoveryState
      ? { discoveryState: () => options.storage.discoveryState?.() }
      : {}),
    ...(options.storage.saveDiscoveryState
      ? { saveDiscoveryState: (state: OAuthDiscoveryState) => options.storage.saveDiscoveryState?.(state) }
      : {}),
    ...(options.storage.invalidateCredentials
      ? { invalidateCredentials: (scope: McpOAuthInvalidateScope) => options.storage.invalidateCredentials?.(scope) }
      : {})
  }
}

export interface StartMcpOAuthOptions {
  serverUrl: string
  storage: McpOAuthStorage
  redirectUrl: string
  /** 发起时生成并由调用方落盘的 state（回调用它找回本次授权） */
  state: string
  scope?: string
}

export interface StartMcpOAuthResult {
  /** 已有 refresh token 且刷新成功（不需要浏览器） */
  authorized: boolean
  /** `authorized: false` 时给出浏览器授权地址 */
  authorizationUrl?: string
}

/** 发起交互式授权：执行发现 / 动态注册并生成授权链接（或现有 refresh token 直接刷新成功） */
export async function startMcpOAuth(options: StartMcpOAuthOptions): Promise<StartMcpOAuthResult> {
  let authorizationUrl: string | undefined
  const provider = createMcpOAuthProvider({
    storage: options.storage,
    redirectUrl: options.redirectUrl,
    interactive: true,
    state: options.state,
    ...(options.scope ? { scope: options.scope } : {}),
    onAuthorizationUrl: (url) => {
      authorizationUrl = url.toString()
    }
  })
  const result = await runAuth(provider, { serverUrl: options.serverUrl })
  if (result === 'AUTHORIZED') return { authorized: true }
  if (!authorizationUrl) throw new Error('OAuth 授权服务器未返回授权链接')
  return { authorized: false, authorizationUrl }
}

export interface CompleteMcpOAuthOptions {
  serverUrl: string
  storage: McpOAuthStorage
  redirectUrl: string
  authorizationCode: string
}

/** 回调换 token：用发起时保存的 client / verifier / discovery 状态完成授权码兑换 */
export async function completeMcpOAuth(options: CompleteMcpOAuthOptions): Promise<void> {
  const provider = createMcpOAuthProvider({
    storage: options.storage,
    redirectUrl: options.redirectUrl,
    interactive: true
  })
  const result = await runAuth(provider, {
    serverUrl: options.serverUrl,
    authorizationCode: options.authorizationCode
  })
  if (result !== 'AUTHORIZED') throw new Error('OAuth 授权未完成')
}
