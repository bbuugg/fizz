/** 防回归：授权回调按 state / 过期校验、换取 token 后清理待办；运行中 provider 只走非交互模式。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Pending = { state: string; redirectUrl: string; startedAt: number }
type Server = {
  id: string
  name: string
  transport?: 'stdio' | 'http' | 'sse'
  url?: string
  auth?: 'none' | 'oauth'
}

const fake = vi.hoisted(() => {
  const servers: Server[] = []
  const pendings = new Map<string, Pending>()
  const tokens = new Map<string, unknown>()
  const domain = {
    findMcpOAuthPendingByState: vi.fn((state: string) => {
      for (const [serverId, pending] of pendings) {
        if (pending.state === state) return { serverId, pending: { ...pending } }
      }
      return undefined
    }),
    clearMcpOAuthPending: vi.fn((serverId: string) => {
      pendings.delete(serverId)
    }),
    listMcpServers: vi.fn(() => servers.map((s) => ({ ...s }))),
    getMcpOAuthStatus: vi.fn(() => ({ authorized: false })),
    getMcpOAuthPending: vi.fn((serverId: string) => pendings.get(serverId)),
    saveMcpOAuthPending: vi.fn((serverId: string, pending: Pending) => {
      pendings.set(serverId, pending)
    }),
    ensureMcpOAuthRedirect: vi.fn(),
    clearMcpOAuthDiscovery: vi.fn(),
    clearMcpOAuthTokens: vi.fn(),
    markMcpOAuthNeedsReauth: vi.fn(),
    mcpOAuthStorage: vi.fn((serverId: string) => ({
      tokens: () => tokens.get(serverId),
      saveTokens: (value: unknown) => {
        tokens.set(serverId, value)
      },
      clientInformation: () => undefined,
      saveClientInformation: () => undefined,
      codeVerifier: () => undefined,
      saveCodeVerifier: () => undefined
    }))
  }
  return { servers, pendings, tokens, domain }
})

vi.mock('./state', () => ({ domain: fake.domain }))
const mcp = vi.hoisted(() => ({
  completeMcpOAuth: vi.fn(),
  startMcpOAuth: vi.fn(),
  createMcpOAuthProvider: vi.fn((options: unknown) => ({ options }))
}))
vi.mock('@fizz/mcp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fizz/mcp')>()),
  completeMcpOAuth: mcp.completeMcpOAuth,
  startMcpOAuth: mcp.startMcpOAuth,
  createMcpOAuthProvider: mcp.createMcpOAuthProvider
}))

import {
  completeMcpOAuthFromCallback,
  mcpOAuthProviderFor,
  resolveMcpOAuthRedirectUrl,
  startMcpOAuthFlow
} from './mcp-oauth'

beforeEach(() => {
  fake.servers.length = 0
  fake.pendings.clear()
  fake.tokens.clear()
  for (const fn of Object.values(fake.domain)) {
    if (typeof fn === 'function' && 'mockClear' in fn) {
      ;(fn as { mockClear: () => void }).mockClear()
    }
  }
  mcp.completeMcpOAuth.mockReset()
  mcp.startMcpOAuth.mockReset()
  mcp.createMcpOAuthProvider.mockClear()
})

describe('MCP OAuth 回调与发起', () => {
  it('回调校验 state / 过期并换取 token', async () => {
    fake.servers.push({ id: 's1', name: 'remote', transport: 'http', url: 'https://mcp.example/mcp', auth: 'oauth' })
    const redirectUrl = 'http://127.0.0.1:9000/api/mcp/oauth/callback'

    expect(await completeMcpOAuthFromCallback(new URLSearchParams({ code: 'c', state: 'missing' }))).toMatchObject({ ok: false, title: '授权已失效' })

    fake.pendings.set('s1', { state: 'old-state', redirectUrl, startedAt: 0 })
    expect(await completeMcpOAuthFromCallback(new URLSearchParams({ code: 'c', state: 'old-state' }))).toMatchObject({ ok: false, title: '授权已过期' })
    expect(fake.pendings.has('s1')).toBe(false)

    fake.pendings.set('s1', { state: 'state-1', redirectUrl, startedAt: Date.now() })
    mcp.completeMcpOAuth.mockResolvedValueOnce(undefined)
    const ok = await completeMcpOAuthFromCallback(new URLSearchParams({ code: 'code-1', state: 'state-1' }))
    expect(ok).toMatchObject({ ok: true, title: '授权成功' })
    expect(mcp.completeMcpOAuth).toHaveBeenCalledWith({
      serverUrl: 'https://mcp.example/mcp',
      redirectUrl,
      authorizationCode: 'code-1',
      storage: expect.anything()
    })
    expect(fake.pendings.has('s1')).toBe(false)

    fake.pendings.set('s1', { state: 'state-2', redirectUrl, startedAt: Date.now() })
    const denied = await completeMcpOAuthFromCallback(
      new URLSearchParams({ error: 'access_denied', error_description: '用户拒绝', state: 'state-2' })
    )
    expect(denied).toMatchObject({ ok: false, title: '授权未完成', message: '用户拒绝' })
    expect(fake.pendings.has('s1')).toBe(false)
  })

  it('发起授权返回授权链接；强制重新授权先清旧 token；非 OAuth / stdio 拒绝', async () => {
    fake.servers.push({ id: 's1', name: 'remote', transport: 'http', url: 'https://mcp.example/mcp', auth: 'oauth' })
    mcp.startMcpOAuth.mockResolvedValueOnce({ authorized: false, authorizationUrl: 'https://auth.example/authorize?x=1' })
    const result = await startMcpOAuthFlow(fake.servers[0]!, new Request('http://localhost:7801/api/mcp/servers/s1/oauth/start', { method: 'POST' }), false)
    expect(result).toEqual({ authorized: false, authorizationUrl: 'https://auth.example/authorize?x=1' })
    expect(fake.domain.saveMcpOAuthPending).toHaveBeenCalledTimes(1)
    expect(fake.pendings.has('s1')).toBe(true)
    // 发起授权前必须清掉旧 discovery 缓存，否则服务端修好元数据后重试仍复用旧元数据
    expect(fake.domain.clearMcpOAuthDiscovery).toHaveBeenCalledWith('s1')

    mcp.startMcpOAuth.mockResolvedValueOnce({ authorized: false, authorizationUrl: 'https://auth.example/authorize?x=2' })
    await startMcpOAuthFlow(fake.servers[0]!, new Request('http://localhost:7801/api/mcp/servers/s1/oauth/start', { method: 'POST' }), true)
    expect(fake.domain.clearMcpOAuthTokens).toHaveBeenCalledWith('s1')

    await expect(startMcpOAuthFlow({ id: 's2', name: 'local', transport: 'stdio', command: 'npx' }, new Request('http://localhost:7801'), false)).rejects.toThrow('不支持 OAuth')
    await expect(startMcpOAuthFlow({ id: 's3', name: 'remote', transport: 'http', url: 'https://mcp.example/mcp' }, new Request('http://localhost:7801'), false)).rejects.toThrow('不支持 OAuth')
  })

  it('redirect_uri 支持显式公网地址与反代头；运行中 provider 只给 OAuth 配置并标非交互', async () => {
    vi.stubEnv('FIZZ_PUBLIC_BASE_URL', 'https://fizz.example.com/')
    expect(await resolveMcpOAuthRedirectUrl(new Request('http://localhost:7801/api/mcp/servers/s1/oauth/start'))).toBe(
      'https://fizz.example.com/api/mcp/oauth/callback'
    )
    vi.stubEnv('FIZZ_PUBLIC_BASE_URL', '')
    expect(
      await resolveMcpOAuthRedirectUrl(
        new Request('http://127.0.0.1:7801/api/mcp/servers/s1/oauth/start', {
          headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'fizz.example.com' }
        })
      )
    ).toBe('https://fizz.example.com/api/mcp/oauth/callback')
    vi.unstubAllEnvs()

    expect(mcpOAuthProviderFor({ id: 's1', name: 'remote', transport: 'http', url: 'https://mcp.example/mcp' })).toBeUndefined()
    const provider = mcpOAuthProviderFor({ id: 's1', name: 'remote', transport: 'http', url: 'https://mcp.example/mcp', auth: 'oauth' })
    expect(provider).toBeTruthy()
    expect(mcp.createMcpOAuthProvider).toHaveBeenLastCalledWith({
      storage: expect.anything(),
      redirectUrl: expect.stringContaining('/api/mcp/oauth/callback'),
      interactive: false,
      onAuthRequired: expect.any(Function)
    })
    const args = mcp.createMcpOAuthProvider.mock.calls.at(-1)?.[0] as { onAuthRequired: () => void }
    args.onAuthRequired()
    expect(fake.domain.markMcpOAuthNeedsReauth).toHaveBeenCalledWith('s1')
  })
})
