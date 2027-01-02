/** 防回归：模型 OAuth 凭据加密落盘、状态脱敏、切换认证方式与删除清理。 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonStore } from './store'
import { AgentDomain } from './domain'
import { normalizeModelOAuthCredential } from './model-oauth'

let dataDir: string
let store: JsonStore
let domain: AgentDomain

const credential = () => ({
  type: 'oauth' as const,
  access: 'access-secret',
  refresh: 'refresh-secret',
  expires: Date.now() + 60 * 60 * 1000,
  accountId: 'acct-1'
})

function oauthInput(providerId = 'openrouter') {
  return {
    name: 'OAuth 网关',
    kind: 'openai-compatible' as const,
    authMode: 'oauth' as const,
    oauthProvider: providerId,
    models: [{ id: 'demo-model' }]
  }
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'fizz-model-oauth-'))
  store = await JsonStore.open(dataDir)
  domain = new AgentDomain(store)
})

afterEach(async () => {
  await store.flush()
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rm(dataDir, { recursive: true, force: true })
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  await rm(dataDir, { recursive: true, force: true })
})

describe('normalizeModelOAuthCredential', () => {
  it('保留已知字段与安全的附加字段，拒绝缺字段的脏数据', () => {
    expect(normalizeModelOAuthCredential(credential())).toEqual(credential())
    expect(normalizeModelOAuthCredential({ ...credential(), type: 'api_key' })).toBeUndefined()
    expect(normalizeModelOAuthCredential({ ...credential(), access: '' })).toBeUndefined()
    expect(normalizeModelOAuthCredential({ ...credential(), expires: Number.NaN })).toBeUndefined()
    expect(normalizeModelOAuthCredential(null)).toBeUndefined()
  })
})

describe('模型 OAuth 配置与凭据', () => {
  it('保存 OAuth 配置后清掉 apiKey / baseURL，并随登录状态派生脱敏视图', () => {
    const view = domain.saveModel({
      ...oauthInput(),
      apiKey: 'should-not-be-stored',
      baseURL: 'https://example.invalid/v1'
    })
    expect(view.authMode).toBe('oauth')
    expect(view.oauthProvider).toBe('openrouter')
    expect(view.hasApiKey).toBe(false)
    expect(view.oauthSignedIn).toBe(false)
    expect(view.baseURL).toBeUndefined()
    expect('apiKey' in view).toBe(false)
    expect('oauthStore' in view).toBe(false)
    expect(domain.listModelOAuthProviders().find((p) => p.id === 'openrouter')?.signedIn).toBe(false)

    domain.saveModelOAuthCredential('openrouter', credential())
    const listed = domain.listModels().find((m) => m.id === view.id)
    expect(listed?.oauthSignedIn).toBe(true)
    expect(domain.listModelOAuthProviders().find((p) => p.id === 'openrouter')?.signedIn).toBe(true)
  })

  it('未登录时解析报人话错误，登录后可解析并附带运行时凭据读写口', async () => {
    const saved = domain.saveModel(oauthInput())
    expect(() => domain.resolveModelConfig(saved.id, 'demo-model')).toThrow('尚未登录')

    domain.saveModelOAuthCredential('openrouter', credential())
    const resolved = domain.resolveModelConfig(saved.id, 'demo-model')
    expect(resolved.apiKey).toBeUndefined()
    expect(resolved.authMode).toBe('oauth')
    expect(resolved.oauthStore).toBeDefined()
    await expect(resolved.oauthStore!.read('openrouter')).resolves.toEqual(credential())
  })

  it('凭据加密落盘且 modify 只在有更新时写回，文件里没有明文令牌', async () => {
    const saved = domain.saveModel(oauthInput())
    domain.saveModelOAuthCredential('openrouter', credential())
    const resolved = domain.resolveModelConfig(saved.id, 'demo-model')
    const next = await resolved.oauthStore!.modify('openrouter', async (current) => {
      expect(current?.access).toBe('access-secret')
      return { ...current!, access: 'rotated-access', expires: Date.now() + 120_000 }
    })
    expect(next?.access).toBe('rotated-access')
    // 返回 undefined 表示保持原值
    const unchanged = await resolved.oauthStore!.modify('openrouter', async () => undefined)
    expect(unchanged?.access).toBe('rotated-access')

    await store.flush()
    const raw = await readFile(join(dataDir, 'agent-core.json'), 'utf8')
    expect(raw).not.toContain('access-secret')
    expect(raw).not.toContain('refresh-secret')
    expect(raw).not.toContain('rotated-access')
    const reloaded = new AgentDomain(await JsonStore.open(dataDir))
    const reloadedStore = reloaded.resolveModelConfig(saved.id, 'demo-model').oauthStore!
    await expect(reloadedStore.read('openrouter')).resolves.toMatchObject({
      access: 'rotated-access',
      refresh: 'refresh-secret',
      accountId: 'acct-1'
    })
  })

  it('切回 API Key 会清掉 OAuth 标记；删除最后一份配置时清掉凭据', () => {
    const saved = domain.saveModel(oauthInput())
    domain.saveModelOAuthCredential('openrouter', credential())

    const switched = domain.saveModel({
      id: saved.id,
      name: 'API Key 网关',
      kind: 'openai',
      authMode: 'apiKey',
      apiKey: 'sk-test',
      models: [{ id: 'demo-model' }]
    })
    expect(switched.authMode).toBeUndefined()
    expect(switched.oauthProvider).toBeUndefined()
    expect(switched.hasApiKey).toBe(true)
    expect(switched.oauthSignedIn).toBeUndefined()
    expect(domain.resolveModelConfig(saved.id, 'demo-model').apiKey).toBe('sk-test')
    // 没有任何配置再引用该 OAuth 厂商时，旧凭据一并清掉
    expect(domain.listModelOAuthProviders().find((p) => p.id === 'openrouter')?.signedIn).toBe(false)

    domain.saveModelOAuthCredential('openrouter', credential())
    const back = domain.saveModel({
      ...oauthInput(),
      id: saved.id,
      models: [{ id: 'demo-model' }]
    })
    expect(back.authMode).toBe('oauth')
    expect(domain.listModelOAuthProviders().find((p) => p.id === 'openrouter')?.signedIn).toBe(true)
    // 还有第二份配置引用同一厂商时，删除第一份不移除凭据
    const second = domain.saveModel(oauthInput())
    domain.deleteModel(back.id)
    expect(domain.listModelOAuthProviders().find((p) => p.id === 'openrouter')?.signedIn).toBe(true)
    domain.deleteModel(second.id)
    expect(domain.listModelOAuthProviders().find((p) => p.id === 'openrouter')?.signedIn).toBe(false)
    expect(store.snapshot().modelOAuth?.openrouter).toBeUndefined()
  })

  it('拒绝不支持的厂商与非法 authMode', () => {
    expect(() => domain.saveModel(oauthInput('not-a-provider'))).toThrow('OAuth 厂商')
    expect(() =>
      domain.saveModel({
        name: 'bad',
        kind: 'openai',
        authMode: 'nope' as never,
        models: []
      })
    ).toThrow('authMode')
    expect(() => domain.saveModelOAuthCredential('google-ai-ultra', credential())).toThrow('不支持')
  })

  it('导出模型配置带认证方式但不带凭据', () => {
    const saved = domain.saveModel(oauthInput())
    domain.saveModelOAuthCredential('openrouter', credential())
    const exported = domain.exportTransfer(['models'])
    const raw = JSON.stringify(exported.payloads)
    expect(raw).toContain('"authMode":"oauth"')
    expect(raw).toContain('"oauthProvider":"openrouter"')
    expect(raw).not.toContain('access-secret')
    expect(raw).not.toContain('refresh-secret')
    expect(domain.listModels().find((m) => m.id === saved.id)?.oauthSignedIn).toBe(true)
  })
})
