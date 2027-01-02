/**
 * 出站代理自动检测：环境变量 → 系统代理（Windows 注册表 / macOS scutil / Linux gsettings）。
 *
 * ## 约束
 *
 * - 同步执行（`spawnSync`）：在保存设置 / 启动配置时就地解析出代理，不做后台轮询；
 * - 检测到的凭据（环境变量 URL / 系统代理值里的账号密码）只放进 `ResolvedProxy` 内存结构，
 *   `ProxyDetection` 回传前端的 `url` 一律不含凭据；
 * - 检测失败一律回落直连，不抛错；
 * - 不解析 PAC 脚本（`AutoConfigURL` / `ProxyAutoConfigEnable` / GNOME `auto` 模式）——
 *   识别到时给出明确提示，由用户改用手动代理；
 * - `env` 必须传「进程启动时的原始代理环境变量快照」（outbound-proxy 持有），不能传被我们
 *   自己注入过代理的 `process.env`，否则会自己检测到自己。
 */
import { spawnSync } from 'node:child_process'
import {
  normalizeBypassList,
  parseProxyUrl,
  proxyBypassEntries,
  type ProxyDetection,
  type ProxyProtocol,
  type ResolvedProxy
} from './proxy'

/** 检测结果（内部同时带 resolved；detection 可安全回传前端） */
export interface AutoProxyResolution {
  resolved: ResolvedProxy | null
  detection: ProxyDetection
}

export interface DetectAutoProxyOptions {
  /** 原始代理环境变量快照（HTTPS_PROXY / HTTP_PROXY / ALL_PROXY / NO_PROXY 等） */
  env?: Record<string, string | undefined>
  platform?: NodeJS.Platform
  /** 注入命令执行器（单测用，避免真的起子进程） */
  run?: (command: string, args: string[]) => string
}

export const AUTO_PROXY_NOT_FOUND_MESSAGE = '未检测到可用的代理，将保持直连'
export const AUTO_PROXY_PAC_MESSAGE = '检测到 PAC 自动配置，暂不支持，请使用手动代理'
export const AUTO_PROXY_FAILED_MESSAGE = '读取系统代理失败，将保持直连'

interface ParsedDetectedProxy {
  protocol: ProxyProtocol
  hostname: string
  port: number
  server: string
  username: string
  password: string
}

export type ParsedSystemProxy = { raw: string; noProxy: string } | { pac: true } | null

function none(message: string): AutoProxyResolution {
  return { resolved: null, detection: { found: false, url: '', source: 'none', message } }
}

function decodeComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** 解析可能带凭据的代理地址（环境变量 / 系统代理用）；`server` 一律不含凭据 */
export function parseDetectedProxyUrl(raw: string): ParsedDetectedProxy | null {
  let text = raw.trim()
  if (!text) return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  const username = decodeComponent(url.username || '')
  const password = decodeComponent(url.password || '')
  const stripped = new URL(url.href)
  stripped.username = ''
  stripped.password = ''
  const parsed = parseProxyUrl(stripped.href)
  if (!parsed.ok) return null
  return {
    protocol: parsed.value.protocol,
    hostname: parsed.value.hostname,
    port: parsed.value.port,
    server: parsed.value.server,
    username,
    password
  }
}

function buildResolved(raw: string, noProxyRaw: string): ResolvedProxy | null {
  const parsed = parseDetectedProxyUrl(raw)
  if (!parsed) return null
  return {
    ...parsed,
    bypass: proxyBypassEntries(normalizeBypassList(noProxyRaw))
  }
}

function hasScheme(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
}

// ---------- 环境变量 ----------

function detectEnvProxy(env: Record<string, string | undefined>): AutoProxyResolution | null {
  const noProxy = env.NO_PROXY ?? env.no_proxy ?? ''
  const candidates = [
    env.HTTPS_PROXY ?? env.https_proxy,
    env.HTTP_PROXY ?? env.http_proxy,
    env.ALL_PROXY ?? env.all_proxy
  ]
  for (const raw of candidates) {
    if (!raw || !raw.trim()) continue
    const resolved = buildResolved(raw, noProxy)
    if (!resolved) continue
    return {
      resolved,
      detection: { found: true, url: resolved.server, source: 'env', message: '' }
    }
  }
  return null
}

// ---------- Windows 注册表 ----------

/**
 * 解析 `reg query HKCU\...\Internet Settings` 的输出。
 *
 * `ProxyServer` 可能是单值 `host:port`，也可能是 `http=host:port;https=...;socks=...`；
 * 只有一个地址可用时优先 `http=` / `https=`（https 目标走 CONNECT 隧道），其次才用 `socks=`。
 */
export function parseWindowsProxySettings(output: string): ParsedSystemProxy {
  const regValue = (name: string): string => {
    const match = output.match(new RegExp(`^\\s*${name}\\s+REG_[A-Z_]+\\s+(.+?)\\s*$`, 'im'))
    return match?.[1]?.trim() ?? ''
  }
  const enabledRaw = regValue('ProxyEnable')
  const enabled = /^0x0*1$/i.test(enabledRaw) || enabledRaw === '1'
  const server = regValue('ProxyServer')
  if (enabled && server) {
    const byProto = new Map<string, string>()
    let bare = ''
    for (const part of server.split(';')) {
      const item = part.trim()
      if (!item) continue
      const eq = item.indexOf('=')
      if (eq > 0) byProto.set(item.slice(0, eq).trim().toLowerCase(), item.slice(eq + 1).trim())
      else if (!bare) bare = item
    }
    const httpValue = byProto.get('http') || byProto.get('https') || bare
    const socksValue = byProto.get('socks')
    let raw = ''
    if (httpValue) raw = hasScheme(httpValue) ? httpValue : `http://${httpValue}`
    else if (socksValue) raw = hasScheme(socksValue) ? socksValue : `socks5://${socksValue}`
    if (raw) {
      const override = regValue('ProxyOverride')
        .split(';')
        .map((item) => item.trim())
        .filter((item) => item && item !== '<local>' && item !== '<-loopback>')
        .join(', ')
      return { raw, noProxy: override }
    }
  }
  if (regValue('AutoConfigURL')) return { pac: true }
  return null
}

// ---------- macOS scutil ----------

/** 解析 `scutil --proxy` 输出（HTTP → HTTPS → SOCKS） */
export function parseMacProxySettings(output: string): ParsedSystemProxy {
  const value = (key: string): string => {
    const match = output.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'm'))
    return match?.[1]?.trim() ?? ''
  }
  if (
    value('ProxyAutoConfigEnable') === '1' ||
    value('ProxyAutoDiscoveryEnable') === '1' ||
    value('ProxyAutoConfigURLString')
  ) {
    return { pac: true }
  }
  const joinHostPort = (host: string, port: string): string =>
    `${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`
  const enabled = (prefix: string): { host: string; port: string } | null => {
    if (value(`${prefix}Enable`) !== '1') return null
    const host = value(`${prefix}Proxy`)
    const port = value(`${prefix}Port`)
    return host && /^\d+$/.test(port) ? { host, port } : null
  }
  const http = enabled('HTTP')
  if (http) return { raw: `http://${joinHostPort(http.host, http.port)}`, noProxy: '' }
  const https = enabled('HTTPS')
  if (https) return { raw: `http://${joinHostPort(https.host, https.port)}`, noProxy: '' }
  const socks = enabled('SOCKS')
  if (socks) return { raw: `socks5://${joinHostPort(socks.host, socks.port)}`, noProxy: '' }
  return null
}

// ---------- Linux（GNOME gsettings） ----------

function stripGsettingsString(output: string): string {
  const trimmed = output.trim()
  return trimmed.startsWith("'") && trimmed.endsWith("'")
    ? trimmed.slice(1, -1).replace(/\\'/g, "'")
    : trimmed
}

/** 解析 `gsettings get org.gnome.system.proxy mode` */
export function parseGnomeProxyMode(output: string): 'manual' | 'auto' | 'none' {
  const mode = stripGsettingsString(output)
  return mode === 'manual' || mode === 'auto' ? mode : 'none'
}

function detectGnomeProxy(run: (command: string, args: string[]) => string): ParsedSystemProxy {
  let mode: 'manual' | 'auto' | 'none'
  try {
    mode = parseGnomeProxyMode(run('gsettings', ['get', 'org.gnome.system.proxy', 'mode']))
  } catch {
    // 没装 gsettings / 非 GNOME 桌面：按未检测到处理
    return null
  }
  if (mode === 'auto') return { pac: true }
  if (mode !== 'manual') return null
  const readHostPort = (schema: string): { host: string; port: string } | null => {
    try {
      const host = stripGsettingsString(run('gsettings', ['get', schema, 'host'])).trim()
      const port = stripGsettingsString(run('gsettings', ['get', schema, 'port'])).trim()
      return host && /^\d+$/.test(port) ? { host, port } : null
    } catch {
      return null
    }
  }
  const http = readHostPort('org.gnome.system.proxy.http')
  if (http) return { raw: `http://${http.host}:${http.port}`, noProxy: '' }
  const https = readHostPort('org.gnome.system.proxy.https')
  if (https) return { raw: `http://${https.host}:${https.port}`, noProxy: '' }
  const socks = readHostPort('org.gnome.system.proxy.socks')
  if (socks) return { raw: `socks5://${socks.host}:${socks.port}`, noProxy: '' }
  return null
}

function defaultRun(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 4000,
    maxBuffer: 1024 * 1024
  })
  if (result.error) throw result.error
  if (result.status !== 0 && !result.stdout) throw new Error(`${command} exited with ${result.status}`)
  return result.stdout ?? ''
}

/**
 * 自动检测当前可用代理：环境变量优先，其次系统代理。
 *
 * 返回值同时带 `resolved`（运行时代理配置）与 `detection`（可回传前端的摘要）。
 */
export function detectAutoProxy(options: DetectAutoProxyOptions = {}): AutoProxyResolution {
  const env = options.env ?? process.env
  const fromEnv = detectEnvProxy(env)
  if (fromEnv) return fromEnv

  const platform = options.platform ?? process.platform
  const run = options.run ?? defaultRun
  try {
    let parsed: ParsedSystemProxy = null
    if (platform === 'win32') {
      parsed = parseWindowsProxySettings(
        run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'])
      )
    } else if (platform === 'darwin') {
      parsed = parseMacProxySettings(run('scutil', ['--proxy']))
    } else if (platform === 'linux') {
      parsed = detectGnomeProxy(run)
    }
    if (parsed && 'pac' in parsed) return none(AUTO_PROXY_PAC_MESSAGE)
    if (parsed) {
      const resolved = buildResolved(parsed.raw, parsed.noProxy)
      if (resolved) {
        return {
          resolved,
          detection: { found: true, url: resolved.server, source: 'system', message: '' }
        }
      }
    }
  } catch {
    return none(AUTO_PROXY_FAILED_MESSAGE)
  }
  return none(AUTO_PROXY_NOT_FOUND_MESSAGE)
}
