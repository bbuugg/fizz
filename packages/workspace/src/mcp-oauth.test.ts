/** 防回归：MCP OAuth 凭据必须加密落盘、视图不带凭据，关闭/换地址/删除都会清理授权状态。 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonStore } from './store'
import { AgentDomain } from './domain'

let dataDir: string
let store: JsonStore
let domain: AgentDomain

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'fizz-mcp-oauth-'))
  store = await JsonStore.open(dataDir)
  domain = new AgentDomain(store)
})

afterEach(async () => {
  await store.flush()
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('MCP OAuth 存储', () => {
  it('token / client / verifier 加密落盘，视图只给状态且重启后可读回', async () => {
    const server = domain.saveMcpServer({
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      auth: 'oauth'
    })
    expect(server.auth).toBe('oauth')
    expect(domain.listMcpServers()[0]?.oauth).toEqual({ authorized: false })

    const storage = domain.mcpOAuthStorage(server.id)
    storage.saveClientInformation({ client_id: 'client-1' })
    storage.saveCodeVerifier('verifier-secret')
    storage.saveTokens({
      access_token: 'access-secret',
      token_type: 'Bearer',
      refresh_token: 'refresh-secret'
    })

    expect(domain.listMcpServers()[0]?.oauth).toEqual({ authorized: true })
    expect(JSON.stringify(domain.listMcpServers())).not.toContain('access-secret')
    await store.flush()
    const raw = await readFile(join(dataDir, 'agent-core.json'), 'utf8')
    expect(raw).not.toContain('access-secret')
    expect(raw).not.toContain('refresh-secret')
    expect(raw).not.toContain('verifier-secret')

    const reopened = new AgentDomain(await JsonStore.open(dataDir))
    const reopenedStorage = reopened.mcpOAuthStorage(server.id)
    expect(reopenedStorage.tokens()).toMatchObject({ access_token: 'access-secret' })
    expect(reopenedStorage.clientInformation()).toEqual({ client_id: 'client-1' })
    expect(reopenedStorage.codeVerifier()).toBe('verifier-secret')
    expect(reopened.listMcpServers()[0]?.oauth).toEqual({ authorized: true })
  })

  it('刷新失败标记需重新授权，重新保存 token 恢复；注销清空记录', () => {
    const server = domain.saveMcpServer({
      name: 'remote',
      transport: 'sse',
      url: 'https://mcp.example/sse',
      auth: 'oauth'
    })
    const storage = domain.mcpOAuthStorage(server.id)
    // 从没拿到过 token 不标「需重新授权」
    domain.markMcpOAuthNeedsReauth(server.id)
    expect(domain.listMcpServers()[0]?.oauth).toEqual({ authorized: false })

    storage.saveTokens({ access_token: 'old', token_type: 'Bearer' })
    domain.markMcpOAuthNeedsReauth(server.id)
    expect(domain.listMcpServers()[0]?.oauth).toEqual({ authorized: false, needsReauth: true })
    expect(domain.getMcpOAuthStatus(server.id)).toEqual({ authorized: false, needsReauth: true })

    storage.saveTokens({ access_token: 'new', token_type: 'Bearer' })
    expect(domain.listMcpServers()[0]?.oauth).toEqual({ authorized: true })

    domain.revokeMcpOAuth(server.id)
    expect(domain.listMcpServers()[0]?.oauth).toEqual({ authorized: false })
    expect(domain.mcpOAuthStorage(server.id).tokens()).toBeUndefined()
  })

  it('关闭 OAuth、换服务地址或删除 server 都会清掉旧凭据', () => {
    const server = domain.saveMcpServer({
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      auth: 'oauth'
    })
    const storage = domain.mcpOAuthStorage(server.id)
    storage.saveTokens({ access_token: 'token-1', token_type: 'Bearer' })

    domain.saveMcpServer({
      id: server.id,
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/mcp'
    })
    expect(domain.mcpOAuthStorage(server.id).tokens()).toBeUndefined()

    domain.saveMcpServer({
      id: server.id,
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      auth: 'oauth'
    })
    storage.saveTokens({ access_token: 'token-2', token_type: 'Bearer' })
    domain.saveMcpServer({
      id: server.id,
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/v2',
      auth: 'oauth'
    })
    expect(domain.mcpOAuthStorage(server.id).tokens()).toBeUndefined()

    storage.saveTokens({ access_token: 'token-3', token_type: 'Bearer' })
    domain.deleteMcpServer(server.id)
    expect(domain.mcpOAuthStorage(server.id).tokens()).toBeUndefined()
  })

  it('重新发起授权前只清 discovery 缓存，不动已注册的客户端信息', () => {
    const server = domain.saveMcpServer({
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      auth: 'oauth'
    })
    const storage = domain.mcpOAuthStorage(server.id)
    storage.saveClientInformation({ client_id: 'client-1' })
    storage.saveDiscoveryState?.({
      authorizationServerUrl: 'https://auth.example',
      authorizationServerMetadata: { issuer: 'https://auth.example' }
    } as never)
    expect(storage.discoveryState?.()).toBeTruthy()

    domain.clearMcpOAuthDiscovery(server.id)
    expect(storage.discoveryState?.()).toBeUndefined()
    expect(storage.clientInformation()).toEqual({ client_id: 'client-1' })
  })

  it('待办授权按 state 找回；回调地址变化时清掉旧的客户端注册信息', () => {
    const server = domain.saveMcpServer({
      name: 'remote',
      transport: 'http',
      url: 'https://mcp.example/mcp',
      auth: 'oauth'
    })
    const pending = {
      state: 'state-abc',
      redirectUrl: 'http://127.0.0.1:9000/api/mcp/oauth/callback',
      startedAt: 100
    }
    domain.saveMcpOAuthPending(server.id, pending)
    expect(domain.findMcpOAuthPendingByState('state-abc')).toEqual({
      serverId: server.id,
      pending
    })
    expect(domain.getMcpOAuthPending(server.id)).toEqual(pending)
    domain.clearMcpOAuthPending(server.id)
    expect(domain.findMcpOAuthPendingByState('state-abc')).toBeUndefined()

    const storage = domain.mcpOAuthStorage(server.id)
    storage.saveClientInformation({ client_id: 'client-1' })
    domain.ensureMcpOAuthRedirect(server.id, 'http://127.0.0.1:9000/api/mcp/oauth/callback')
    expect(storage.clientInformation()).toEqual({ client_id: 'client-1' })
    domain.ensureMcpOAuthRedirect(server.id, 'http://127.0.0.1:9001/api/mcp/oauth/callback')
    expect(storage.clientInformation()).toBeUndefined()
  })
})
