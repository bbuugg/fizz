/** 映射校验两端共用；只投影白名单字段，拒绝把任意 FRP 插件/凭据夹进配置。 */
import type { ProxyRule, ProxyType } from './types'

export function port(value: unknown, allowZero = false): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < (allowZero ? 0 : 1) || value > 65535) {
    throw new Error('端口必须是 1–65535 的整数（关闭端口可为 0）')
  }
  return value
}

export function parseProxies(value: string): ProxyRule[] {
  if (value.length > 128 * 1024) throw new Error('映射规则过大')
  let list: unknown
  try { list = JSON.parse(value) } catch { throw new Error('映射规则必须是 JSON 数组') }
  if (!Array.isArray(list) || list.length > 200) throw new Error('映射规则必须是 JSON 数组，最多 200 条')
  const names = new Set<string>()
  const bindings = new Set<string>()
  return list.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('映射规则无效')
    const p = raw as Record<string, unknown>
    const name = typeof p.name === 'string' ? p.name.trim() : ''
    if (!/^[\p{L}\p{N}_.-]{1,64}$/u.test(name)) throw new Error('映射名称限 1–64 位字母、数字、中文、点、横线或下划线')
    if (names.has(name)) throw new Error('映射名称不能重复')
    names.add(name)
    if (!['tcp', 'udp', 'http', 'https'].includes(String(p.type))) throw new Error('不支持的映射协议')
    const type = p.type as ProxyType
    const localIP = typeof p.localIP === 'string' ? p.localIP.trim() : '127.0.0.1'
    if (!localIP || localIP.length > 253 || /[\s/\\\x00-\x1f]/.test(localIP)) throw new Error('本地地址无效')
    const result: ProxyRule = { name, type, localIP, localPort: port(p.localPort) }
    if (type === 'tcp' || type === 'udp') {
      result.remotePort = port(p.remotePort)
      const binding = `${type}:${result.remotePort}`
      if (bindings.has(binding)) throw new Error('同一协议的远端端口不能重复')
      bindings.add(binding)
    } else {
      if (!Array.isArray(p.customDomains) || !p.customDomains.length || p.customDomains.length > 20) throw new Error('HTTP / HTTPS 映射必须填写域名')
      result.customDomains = p.customDomains.map((domain: unknown) => {
        if (typeof domain !== 'string' || domain.length > 253 || !/^(?:\*\.)?[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(domain)) throw new Error('域名无效，请勿包含协议或端口')
        const key = `${type}:${domain.toLowerCase()}`
        if (bindings.has(key)) throw new Error('同一协议的域名不能重复')
        bindings.add(key)
        return domain.toLowerCase()
      })
    }
    return result
  })
}
