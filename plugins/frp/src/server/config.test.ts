/** 配置生成只允许声明的能力，凭据不进入管理端口或日志。 */
import { describe, expect, it } from 'vitest'
import { createConfig, readSettings, redact } from './config'
describe('FRP configuration', () => {
  it('requires an explicit token instead of launching an unauthenticated server', () => {
    expect(() => createConfig(readSettings({ role: 'frps' }).frps)).toThrow('Token')
  })
  it('creates a client config with TLS and explicit proxy rules, without HTTP administration', () => {
    const config = JSON.parse(createConfig(readSettings({ token: 's3cret', serverAddr: 'frp.example.com' }).frpc))
    expect(config).toMatchObject({ serverAddr: 'frp.example.com', serverPort: 7000, loginFailExit: false, auth: { method: 'token', token: 's3cret' }, transport: { tls: { enable: true } }, proxies: [] })
    expect(config).not.toHaveProperty('webServer')
  })
  it('creates a server config without any client settings', () => {
    const config = JSON.parse(createConfig(readSettings({ role: 'frps', token: 's3cret', vhostHTTPPort: 8080 }).frps))
    expect(config).toMatchObject({ bindAddr: '0.0.0.0', bindPort: 7000, vhostHTTPPort: 8080, transport: { tls: { force: true } } })
    expect(config).not.toHaveProperty('proxies')
    expect(config).not.toHaveProperty('serverAddr')
  })
  it('keeps independent credentials, paths and automatic startup flags', () => {
    const settings = readSettings({ frpcToken: 'client', frpsToken: 'server', frpcBinaryPath: '/client', frpsBinaryPath: '/server', frpcAutoStart: true, frpsAutoStart: false })
    expect(settings.frpc).toMatchObject({ token: 'client', binaryPath: '/client', autoStart: true })
    expect(settings.frps).toMatchObject({ token: 'server', binaryPath: '/server', autoStart: false })
    expect(JSON.parse(createConfig(settings.frpc)).auth.token).toBe('client')
    expect(JSON.parse(createConfig(settings.frps)).auth.token).toBe('server')
  })
  it('preserves legacy settings only for their old role and honors explicit new overrides', () => {
    const legacy = { role: 'frps' as const, token: 'legacy', binaryPath: '/legacy', autoStart: true }
    expect(readSettings(legacy).frps).toMatchObject({ token: 'legacy', binaryPath: '/legacy', autoStart: true })
    expect(readSettings(legacy).frpc).toMatchObject({ token: '', binaryPath: undefined, autoStart: false })
    expect(readSettings({ ...legacy, frpsToken: '', frpsBinaryPath: '', frpsAutoStart: false }).frps)
      .toMatchObject({ token: '', binaryPath: '', autoStart: false })
  })
  it('validates only the role being started', () => {
    const badServer = readSettings({ frpcToken: 'client', frpsToken: 'server', bindPort: 999999 })
    expect(() => createConfig(badServer.frpc)).not.toThrow()
    expect(() => createConfig(badServer.frps)).toThrow('端口')
    const badClient = readSettings({ frpcToken: 'client', frpsToken: 'server', proxies: 'invalid' })
    expect(() => createConfig(badClient.frps)).not.toThrow()
    expect(() => createConfig(badClient.frpc)).toThrow()
  })
  it('redacts literal and JSON-escaped tokens while stripping terminal controls', () => {
    const token = 'secret"\\value'
    expect(redact(`${token} ${JSON.stringify(token).slice(1, -1)}\x1b[31m`, token)).toBe('[REDACTED] [REDACTED]')
  })
  it('does not reveal a token when terminal control removal rejoins its fragments', () => {
    expect(redact('secret\x1b[31m-token\r', 'secret-token')).toBe('[REDACTED]')
  })
  it('does not silently repair invalid settings', () => {
    expect(() => createConfig(readSettings({ frpcToken: 'test', serverPort: 65536 }).frpc)).toThrow('端口')
    expect(() => createConfig(readSettings({ frpcToken: 'test', serverAddr: 'https://example.com' }).frpc)).toThrow('地址')
  })
})
