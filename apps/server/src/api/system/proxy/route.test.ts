/** 防回归：保存 / 测试必须先检查合并后的认证 SOCKS5（包括沿用的密码），失败不落盘、不改全局代理、不联网。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveProxyConfig, type ProxyRuntimeConfig, type ProxySettingsPatch, type ResolvedProxy } from '@fizz/workspace/proxy'

const mocks = vi.hoisted(() => ({
  config: { settings: { mode: 'manual', url: 'socks5://proxy.example:1080', username: '', noProxy: '' }, password: '' } as ProxyRuntimeConfig,
  auto: null as ResolvedProxy | null,
  save: vi.fn(), configure: vi.fn(), draft: vi.fn(), resolve: vi.fn(), test: vi.fn()
}))
vi.mock('@/lib/server/state', () => ({
  domain: {
    getProxySettings: () => ({ settings: mocks.config.settings, hasPassword: Boolean(mocks.config.password) }),
    getProxyRuntimeConfig: () => mocks.config,
    resolveProxyDraftConfig: mocks.draft,
    saveProxySettings: mocks.save
  }
}))
vi.mock('@/lib/server/outbound-proxy', () => ({
  configureOutboundProxy: mocks.configure,
  resolveProxyRuntime: mocks.resolve,
  testOutboundProxy: mocks.test,
  getAutoProxyDetection: () => null,
  previewAutoProxyDetection: () => null
}))
vi.mock('@/lib/server/proxy-settings', () => import('../../../server/proxy-settings'))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status })
}))
import { POST as save } from './route'
import { POST as testConnection } from './test/route'

function request(body: ProxySettingsPatch = {}) {
  return new Request('http://localhost/api/system/proxy', { method: 'POST', body: JSON.stringify(body) })
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.config = { settings: { mode: 'manual', url: 'socks5://proxy.example:1080', username: '', noProxy: '' }, password: '' }
  mocks.auto = null
  mocks.draft.mockImplementation((patch: ProxySettingsPatch) => ({
    settings: { ...mocks.config.settings, ...patch },
    password: patch.password === null ? '' : patch.password || mocks.config.password
  }))
  mocks.resolve.mockImplementation((config: ProxyRuntimeConfig) => ({
    resolved: config.settings.mode === 'auto' ? mocks.auto : resolveProxyConfig(config.settings, config.password),
    detection: null
  }))
  mocks.test.mockResolvedValue({ ok: true, message: '代理连接正常' })
})

describe('全局代理兼容性闸', () => {
  it('带用户名的 SOCKS5 保存前返回 400，不落盘也不改代理', async () => {
    const response = await save(request({ username: 'alice' }))
    expect(response.status).toBe(400)
    expect((await response.json()).error).toContain('SOCKS5')
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.configure).not.toHaveBeenCalled()
  })

  it('沿用已存密码也要拒绝，而不是只检查本次提交的密码', async () => {
    mocks.config.password = 'retained-secret'
    const response = await save(request({ password: '' }))
    expect(response.status).toBe(400)
    expect(mocks.draft).toHaveBeenCalledWith({})
    expect(mocks.save).not.toHaveBeenCalled()
    expect(await response.text()).not.toContain('retained-secret')
  })

  it('清除密码后允许保存无认证 SOCKS5', async () => {
    mocks.config.password = 'retained-secret'
    expect((await save(request({ password: null }))).status).toBe(200)
    expect(mocks.save).toHaveBeenCalledWith({ password: null })
    expect(mocks.configure).toHaveBeenCalledOnce()
  })

  it('HTTP(S) 认证代理仍可保存', async () => {
    expect((await save(request({ url: 'https://proxy.example:8443', username: 'alice', password: 'secret' }))).status).toBe(200)
    expect(mocks.save).toHaveBeenCalledOnce()
    expect(mocks.configure).toHaveBeenCalledOnce()
  })

  it('允许切到直连以禁用旧的不兼容代理', async () => {
    mocks.config.password = 'retained-secret'
    expect((await save(request({ mode: 'direct' }))).status).toBe(200)
    expect(mocks.save).toHaveBeenCalledWith({ mode: 'direct' })
  })

  it('自动检测到认证 SOCKS5 时同样在保存前拒绝', async () => {
    mocks.auto = resolveProxyConfig({ ...mocks.config.settings, username: 'alice' }, '')
    expect((await save(request({ mode: 'auto' }))).status).toBe(400)
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.configure).not.toHaveBeenCalled()
  })

  it('测试连接前拒绝沿用密码的 SOCKS5，不发网络请求', async () => {
    mocks.config.password = 'retained-secret'
    expect((await testConnection(request())).status).toBe(400)
    expect(mocks.test).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.configure).not.toHaveBeenCalled()
  })

  it('无认证 SOCKS5 的连通性测试仍正常且不改变设置', async () => {
    expect((await testConnection(request())).status).toBe(200)
    expect(mocks.test).toHaveBeenCalledWith(expect.objectContaining({ protocol: 'socks5', username: '', password: '' }))
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.configure).not.toHaveBeenCalled()
  })
})
