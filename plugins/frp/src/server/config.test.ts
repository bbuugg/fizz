/** 配置生成只允许声明的能力，凭据不进入管理端口或日志。 */
import { describe, expect, it } from 'vitest'
import { createConfig, readSettings, redact } from './config'
describe('FRP configuration', () => {
  it('requires an explicit token instead of launching an unauthenticated server', () => {
    expect(() => createConfig(readSettings({ role: 'frps' }))).toThrow('Token')
  })
  it('creates a client config with TLS and explicit proxy rules, without HTTP administration', () => {
    const config = JSON.parse(createConfig(readSettings({ token: 's3cret', serverAddr: 'frp.example.com' })))
    expect(config).toMatchObject({ serverAddr: 'frp.example.com', serverPort: 7000, loginFailExit: false, auth: { method: 'token', token: 's3cret' }, transport: { tls: { enable: true } }, proxies: [] })
    expect(config).not.toHaveProperty('webServer')
  })
  it('creates a server config without any client settings', () => {
    const config = JSON.parse(createConfig(readSettings({ role: 'frps', token: 's3cret', vhostHTTPPort: 8080 })))
    expect(config).toMatchObject({ bindAddr: '0.0.0.0', bindPort: 7000, vhostHTTPPort: 8080, transport: { tls: { force: true } } })
    expect(config).not.toHaveProperty('proxies')
    expect(config).not.toHaveProperty('serverAddr')
  })
  it('redacts literal and JSON-escaped tokens while stripping terminal controls', () => {
    const token = 'secret"\\value'
    expect(redact(`${token} ${JSON.stringify(token).slice(1, -1)}\x1b[31m`, token)).toBe('[REDACTED] [REDACTED]')
  })
  it('does not reveal a token when terminal control removal rejoins its fragments', () => {
    expect(redact('secret\x1b[31m-token\r', 'secret-token')).toBe('[REDACTED]')
  })
  it('does not silently repair invalid settings', () => {
    expect(() => readSettings({ serverPort: 65536 })).toThrow('端口')
    expect(() => readSettings({ serverAddr: 'https://example.com' })).toThrow('地址')
  })
})
