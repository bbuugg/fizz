/** 防止无效端口、重复名称/绑定及任意配置字段进入生成的 FRP 配置。 */
import { describe, expect, it } from 'vitest'
import { parseProxies } from './proxies'
const tcp = { name: 'web', type: 'tcp', localIP: '127.0.0.1', localPort: 8080, remotePort: 6000 }
describe('proxy validation', () => {
  it('projects only supported fields', () => {
    expect(parseProxies(JSON.stringify([{ ...tcp, token: 'secret', plugin: { type: 'unix_domain_socket' } }]))).toEqual([tcp])
  })
  it('rejects duplicate names', () => {
    expect(() => parseProxies(JSON.stringify([tcp, tcp]))).toThrow('名称不能重复')
  })
  it('rejects duplicate TCP ports but allows the same UDP port', () => {
    expect(() => parseProxies(JSON.stringify([tcp, { ...tcp, name: 'other' }]))).toThrow('远端端口不能重复')
    expect(parseProxies(JSON.stringify([tcp, { ...tcp, name: 'dns', type: 'udp' }]))).toHaveLength(2)
  })
  it('rejects fractional, zero and oversized ports', () => {
    expect(() => parseProxies(JSON.stringify([{ ...tcp, localPort: 1.5 }]))).toThrow('端口')
    expect(() => parseProxies(JSON.stringify([{ ...tcp, remotePort: 0 }]))).toThrow('端口')
    expect(() => parseProxies(JSON.stringify([{ ...tcp, localPort: 65536 }]))).toThrow('端口')
  })
  it('normalizes domains and removes stale port fields when switching protocol', () => {
    expect(parseProxies(JSON.stringify([{ ...tcp, type: 'https', customDomains: ['Example.COM'] }]))).toEqual([
      { name: 'web', type: 'https', localIP: '127.0.0.1', localPort: 8080, customDomains: ['example.com'] }
    ])
  })
  it('rejects missing domains and URLs in domain fields', () => {
    expect(() => parseProxies(JSON.stringify([{ ...tcp, type: 'http' }]))).toThrow('必须填写域名')
    expect(() => parseProxies(JSON.stringify([{ ...tcp, type: 'https', customDomains: ['https://example.com'] }]))).toThrow('域名无效')
  })
  it('rejects malformed and oversized lists', () => {
    expect(() => parseProxies('{')).toThrow('JSON')
    expect(() => parseProxies('{}')).toThrow('JSON')
    expect(() => parseProxies(JSON.stringify(Array(201).fill(tcp)))).toThrow('200')
  })
})
