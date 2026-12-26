/** 防回归：Electron file:// 父窗口的消息 origin 可序列化为 null，不能因此丢弃端口。 */
import { describe, expect, it } from 'vitest'
import { acceptsOfficeConnection } from './connection'

const parent = {}
const port = {}
const token = 'private-frame-token'
function event(origin: string, source: unknown = parent, suppliedToken = token) {
  return { origin, source, data: { type: 'office:connect', token: suppliedToken }, ports: [port] }
}
describe('Office 沙箱连接', () => {
  it('支持桌面 file:// 的不透明消息来源及 file:// 序列化', () => {
    expect(acceptsOfficeConnection(event('null'), parent, 'file://', token)).toBe(true)
    expect(acceptsOfficeConnection(event('file://'), parent, 'file://', token)).toBe(true)
    expect(acceptsOfficeConnection(event('null'), parent, 'null', token)).toBe(true)
  })
  it('Web 仍要求精确来源，不接受 null 或相似域名', () => {
    expect(acceptsOfficeConnection(event('https://app.example'), parent, 'https://app.example', token)).toBe(true)
    for (const origin of ['null', 'file://', 'https://app.example.attacker.test', 'http://app.example']) {
      expect(acceptsOfficeConnection(event(origin), parent, 'https://app.example', token)).toBe(false)
    }
  })
  it('来源字符串相同也不能代替父窗口身份和每帧随机令牌', () => {
    expect(acceptsOfficeConnection(event('null', {}), parent, 'null', token)).toBe(false)
    expect(acceptsOfficeConnection(event('null', parent, 'other-frame'), parent, 'file://', token)).toBe(false)
    expect(acceptsOfficeConnection({ ...event('null'), ports: [] }, parent, 'file://', token)).toBe(false)
    expect(acceptsOfficeConnection({ ...event('null'), data: null }, parent, 'file://', token)).toBe(false)
    expect(acceptsOfficeConnection(event('https://evil.test'), parent, 'file://', token)).toBe(false)
  })
})
