/** 生成 FRP 原生 JSON 配置；不启用额外的 HTTP 管理端口。 */
import { port, parseProxies } from '../shared/proxies'
import type { FrpSettings, Role } from '../shared/types'

function address(value: string | undefined, fallback: string): string {
  const text = (value ?? fallback).trim()
  if (!text || text.length > 253 || /[\s/\\\x00-\x1f]/.test(text)) throw new Error('监听地址或服务端地址无效')
  return text
}

export function readSettings(config: FrpSettings = {}) {
  if (config.role !== undefined && !['frpc', 'frps'].includes(config.role)) throw new Error('运行模式无效')
  const legacyRole: Role = config.role ?? 'frpc'
  function forRole(role: Role) {
    const legacy = role === legacyRole
    return {
      role,
      autoStart: config[`${role}AutoStart`] ?? (legacy && config.autoStart === true),
      binaryPath: (config[`${role}BinaryPath`] ?? (legacy ? config.binaryPath : undefined))?.trim(),
      token: config[`${role}Token`] ?? (legacy ? config.token : undefined) ?? '',
      serverAddr: config.serverAddr ?? '127.0.0.1',
      serverPort: config.serverPort ?? 7000,
      bindAddr: config.bindAddr ?? '0.0.0.0',
      bindPort: config.bindPort ?? 7000,
      vhostHTTPPort: config.vhostHTTPPort ?? 0,
      vhostHTTPSPort: config.vhostHTTPSPort ?? 0,
      proxies: config.proxies ?? '[]'
    }
  }
  // 各模式启动时独立校验：坏的 frpc 映射不能阻止 frps 的查询、启动或停止。
  return { frpc: forRole('frpc'), frps: forRole('frps') }
}
export type Settings = ReturnType<typeof readSettings>[Role]

export function createConfig(settings: Settings): string {
  if (!settings.token.trim()) throw new Error('请先在设置页配置认证 Token')
  const common = { auth: { method: 'token', token: settings.token }, log: { to: 'console', level: 'info', disablePrintColor: true } }
  return JSON.stringify(settings.role === 'frpc' ? {
    ...common, serverAddr: address(settings.serverAddr, '127.0.0.1'), serverPort: port(settings.serverPort),
    loginFailExit: false, transport: { tls: { enable: true } }, proxies: parseProxies(settings.proxies)
  } : {
    ...common, bindAddr: address(settings.bindAddr, '0.0.0.0'), bindPort: port(settings.bindPort),
    vhostHTTPPort: port(settings.vhostHTTPPort, true), vhostHTTPSPort: port(settings.vhostHTTPSPort, true),
    transport: { tls: { force: true } }
  }, null, 2)
}

export function redact(text: string, token: string): string {
  const clean = (value: string) => value.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
  // 先规范化终端控制符，再脱敏，避免控制符移除后重新拼出明文 token。
  let result = clean(text)
  if (token) {
    for (const value of [clean(token), JSON.stringify(token).slice(1, -1)].filter(Boolean)) result = result.split(value).join('[REDACTED]')
  }
  return result
}
