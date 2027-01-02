/**
 * 防回归：代理地址校验 / 绕过清单 / 子进程环境变量 / Playwright 选项必须彼此一致。
 *
 * 认证 SOCKS5 必须在交给内置浏览器前拒绝，不能静默丢凭据或回落直连。
 * 这里冻结的是「配了代理之后谁能直连、凭据怎么编码、socks 用什么协议」这些容易在后续
 * 改动里悄悄漂掉的口径（例如回环被代理、密码没转义、socks5 写成 socks5h 给 undici）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildProxyEnv,
  getActiveProxy,
  normalizeProxySettings,
  parseProxyUrl,
  playwrightProxyOption,
  proxyBypassEntries,
  proxyUrlForEnv,
  redactProxyText,
  resolveProxyConfig,
  setActiveProxy,
  shouldBypassProxy
} from './proxy'

describe('parseProxyUrl', () => {
  it('规范化 http / https / socks 地址并补默认端口', () => {
    expect(parseProxyUrl('http://127.0.0.1:7890')).toMatchObject({
      ok: true,
      value: { protocol: 'http', hostname: '127.0.0.1', port: 7890, server: 'http://127.0.0.1:7890' }
    })
    expect(parseProxyUrl('https://proxy.example.com')).toMatchObject({
      ok: true,
      value: { protocol: 'https', port: 443, server: 'https://proxy.example.com:443' }
    })
    for (const raw of ['socks5://127.0.0.1:1080', 'socks5h://127.0.0.1:1080', 'socks://127.0.0.1:1080']) {
      expect(parseProxyUrl(raw)).toMatchObject({
        ok: true,
        value: { protocol: 'socks5', port: 1080, server: 'socks5://127.0.0.1:1080' }
      })
    }
  })

  it('拒绝带凭据、非代理协议和带路径的地址', () => {
    expect(parseProxyUrl('http://user:pass@127.0.0.1:7890')).toMatchObject({ ok: false })
    expect(parseProxyUrl('ftp://127.0.0.1:21')).toMatchObject({ ok: false })
    expect(parseProxyUrl('http://127.0.0.1:7890/path')).toMatchObject({ ok: false })
    expect(parseProxyUrl('')).toMatchObject({ ok: false })
  })
})

describe('normalizeProxySettings', () => {
  it('缺省 / 损坏的数据回落直连；合法手动代理保留规范化地址与密文密码', () => {
    expect(normalizeProxySettings(undefined)).toMatchObject({ mode: 'direct', url: '' })
    expect(normalizeProxySettings({ mode: 'manual', url: 'not a url' })).toMatchObject({
      mode: 'direct',
      url: ''
    })
    expect(
      normalizeProxySettings({
        mode: 'manual',
        url: 'socks5://127.0.0.1',
        username: ' alice ',
        noProxy: '.corp.local, LOCALHOST',
        password: 'enc:v1:cipher'
      })
    ).toEqual({
      mode: 'manual',
      url: 'socks5://127.0.0.1:1080',
      username: 'alice',
      noProxy: '.corp.local, localhost',
      password: 'enc:v1:cipher'
    })
  })
})

describe('shouldBypassProxy / proxyBypassEntries', () => {
  it('本机回环始终绕过，域名条目覆盖自身与子域名', () => {
    for (const host of ['localhost', 'app.localhost', '127.0.0.1', '127.8.8.8', '::1', '[::1]']) {
      expect(shouldBypassProxy(host, '')).toBe(true)
    }
    expect(shouldBypassProxy('api.example.com', '')).toBe(false)
    expect(shouldBypassProxy('corp.local', '.corp.local')).toBe(true)
    expect(shouldBypassProxy('git.corp.local', 'corp.local')).toBe(true)
    expect(shouldBypassProxy('evilcorp.local', 'corp.local')).toBe(false)
    expect(shouldBypassProxy('anything.example', '*')).toBe(true)
  })

  it('默认回环项总在完整绕过清单开头', () => {
    expect(proxyBypassEntries('corp.local')).toEqual(['localhost', '127.0.0.1', '::1', 'corp.local'])
    expect(proxyBypassEntries('localhost, 127.0.0.1')).toEqual(['localhost', '127.0.0.1', '::1'])
  })
})

describe('环境变量与运行时解析', () => {
  const resolved = resolveProxyConfig(
    { mode: 'manual', url: 'http://127.0.0.1:7890', username: 'u@x', noProxy: 'corp.local' },
    'p:ss'
  )!

  it('凭据按 URL 编码，socks 输出 socks5h（让代理端解析 DNS）', () => {
    expect(proxyUrlForEnv(resolved)).toBe('http://u%40x:p%3Ass@127.0.0.1:7890')
    const socks = resolveProxyConfig(
      { mode: 'manual', url: 'socks5://127.0.0.1:1080', username: '', noProxy: '' },
      ''
    )!
    expect(proxyUrlForEnv(socks)).toBe('socks5h://127.0.0.1:1080')
    expect(buildProxyEnv(socks).HTTPS_PROXY).toBe('socks5h://127.0.0.1:1080')
  })

  it('HTTP(S)_PROXY / ALL_PROXY 都写，NO_PROXY 含回环；直连时全部清空', () => {
    const env = buildProxyEnv(resolved)
    expect(env.HTTP_PROXY).toBe('http://u%40x:p%3Ass@127.0.0.1:7890')
    expect(env.https_proxy).toBe(env.HTTPS_PROXY)
    expect(env.ALL_PROXY).toBe(env.HTTPS_PROXY)
    expect(env.NO_PROXY).toBe('localhost,127.0.0.1,::1,corp.local')
    expect(env.NODE_USE_ENV_PROXY).toBe('1')
    expect(Object.values(buildProxyEnv(null)).every((value) => value === undefined)).toBe(true)
  })

  it('Playwright 选项带 server / 账号密码与绕过清单；直连返回 undefined', () => {
    expect(playwrightProxyOption(resolved)).toEqual({
      server: 'http://127.0.0.1:7890',
      bypass: 'localhost,127.0.0.1,[::1],corp.local,<local>',
      username: 'u@x',
      password: 'p:ss'
    })
    expect(playwrightProxyOption(null)).toBeUndefined()
  })
})

describe('redactProxyText', () => {
  it('打码 URL 里的凭据与原始 / 编码后的密码', () => {
    expect(redactProxyText('connect failed: http://alice:secret@proxy:8080', ['secret'])).toBe(
      'connect failed: http://***@proxy:8080'
    )
    expect(redactProxyText('auth p:ss failed', ['p:ss'])).toBe('auth *** failed')
    expect(redactProxyText('auth p%3Ass failed', ['p:ss'])).toBe('auth *** failed')
  })
})

describe('生效快照', () => {
  afterEach(() => setActiveProxy(null))

  it('setActiveProxy 与 getActiveProxy 读写同一份', () => {
    const resolved = resolveProxyConfig(
      { mode: 'manual', url: 'http://127.0.0.1:7890', username: '', noProxy: '' },
      ''
    )
    setActiveProxy(resolved)
    expect(getActiveProxy()).toBe(resolved)
  })
})

describe('浏览器 SOCKS5 兼容性', () => {
  it('拒绝需要用户名的 SOCKS5 代理', () => {
    const resolved = resolveProxyConfig({ mode: 'manual', url: 'socks5://proxy.example:1080', username: 'alice', noProxy: '' }, '')
    expect(() => playwrightProxyOption(resolved)).toThrow('SOCKS5')
  })

  it('拒绝仅设置密码的 SOCKS5 代理', () => {
    const resolved = resolveProxyConfig({ mode: 'manual', url: 'socks5://proxy.example:1080', username: '', noProxy: '' }, 'secret')
    expect(() => playwrightProxyOption(resolved)).toThrow('SOCKS5')
  })

  it('仍允许无认证 SOCKS5 代理', () => {
    const resolved = resolveProxyConfig({ mode: 'manual', url: 'socks5://proxy.example:1080', username: '', noProxy: '' }, '')
    expect(playwrightProxyOption(resolved)).toMatchObject({ server: 'socks5://proxy.example:1080' })
    expect(playwrightProxyOption(resolved)).not.toHaveProperty('username')
  })
})
