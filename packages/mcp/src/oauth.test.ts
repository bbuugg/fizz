/** 防回归：OAuth provider 的交互/运行两种模式边界（运行中不得偷发注册或授权、缺 token 明确报需授权）。 */
import { describe, expect, it, vi } from 'vitest'
import type {
  OAuthClientInformationMixed,
  OAuthTokens
} from '@modelcontextprotocol/sdk/shared/auth.js'
import type { OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import {
  createMcpOAuthProvider,
  McpOAuthRequiredError,
  type McpOAuthStorage
} from './oauth'

const redirectUrl = 'http://127.0.0.1:7777/api/mcp/oauth/callback'

function memoryStorage(): McpOAuthStorage & {
  snapshot(): {
    clientInformation?: OAuthClientInformationMixed
    tokens?: OAuthTokens
    codeVerifier?: string
    discoveryState?: OAuthDiscoveryState
  }
} {
  let clientInformation: OAuthClientInformationMixed | undefined
  let tokens: OAuthTokens | undefined
  let codeVerifier: string | undefined
  let discoveryState: OAuthDiscoveryState | undefined
  return {
    clientInformation: () => clientInformation,
    saveClientInformation: (info) => {
      clientInformation = info
    },
    tokens: () => tokens,
    saveTokens: (value) => {
      tokens = value
    },
    codeVerifier: () => codeVerifier,
    saveCodeVerifier: (value) => {
      codeVerifier = value
    },
    discoveryState: () => discoveryState,
    saveDiscoveryState: (value) => {
      discoveryState = value
    },
    invalidateCredentials: (scope) => {
      if (scope === 'all' || scope === 'client') clientInformation = undefined
      if (scope === 'all' || scope === 'tokens') tokens = undefined
      if (scope === 'all' || scope === 'verifier') codeVerifier = undefined
      if (scope === 'all' || scope === 'discovery') discoveryState = undefined
    },
    snapshot: () => ({ clientInformation, tokens, codeVerifier, discoveryState })
  }
}

describe('createMcpOAuthProvider', () => {
  it('交互模式透传存储、state、元数据并输出授权链接', async () => {
    const storage = memoryStorage()
    let captured: URL | undefined
    const provider = createMcpOAuthProvider({
      storage,
      redirectUrl,
      interactive: true,
      state: 'state-1',
      scope: 'mcp:read',
      onAuthorizationUrl: (url) => {
        captured = url
      }
    })

    expect(provider.redirectUrl).toBe(redirectUrl)
    expect(String(provider.clientMetadata.redirect_uris[0])).toBe(redirectUrl)
    expect(provider.clientMetadata.client_name).toBe('Fizz')
    expect(provider.clientMetadata.scope).toBe('mcp:read')
    expect(await provider.state?.()).toBe('state-1')

    await provider.saveCodeVerifier('verifier-1')
    expect(await provider.codeVerifier()).toBe('verifier-1')
    await provider.saveClientInformation?.({ client_id: 'client-1' })
    expect(await provider.clientInformation()).toEqual({ client_id: 'client-1' })

    const url = new URL('https://auth.example/authorize?state=state-1')
    await provider.redirectToAuthorization(url)
    expect(captured?.toString()).toBe(url.toString())
  })

  it('运行中模式缺 token / 尝试保存 verifier / 生成授权链接都被拦截并标记需授权', async () => {
    const storage = memoryStorage()
    const onAuthRequired = vi.fn()
    const provider = createMcpOAuthProvider({
      storage,
      redirectUrl,
      interactive: false,
      onAuthRequired
    })

    await expect(provider.tokens()).rejects.toBeInstanceOf(McpOAuthRequiredError)
    await expect(provider.saveCodeVerifier('v')).rejects.toBeInstanceOf(McpOAuthRequiredError)
    await expect(
      provider.redirectToAuthorization(new URL('https://auth.example/authorize'))
    ).rejects.toBeInstanceOf(McpOAuthRequiredError)
    expect(onAuthRequired).toHaveBeenCalled()

    onAuthRequired.mockClear()
    await provider.saveTokens({ access_token: 'token-1', token_type: 'Bearer' })
    expect(await provider.tokens()).toMatchObject({ access_token: 'token-1' })
    expect(onAuthRequired).not.toHaveBeenCalled()
  })
})
