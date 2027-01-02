/**
 * 出站网络代理配置（全局一份，落 `CoreData.proxySettings`）。
 *
 * ## 范围
 *
 * 服务端进程发出的出站请求（AI 模型 / 上游探测 / web_fetch / MCP HTTP/SSE / OAuth 等走
 * Node 全局 fetch）、Agent 执行的命令行子进程（通过 `HTTP(S)_PROXY` / `ALL_PROXY` /
 * `NO_PROXY` 环境变量）以及内置 Playwright 浏览器（launch 的 `proxy` 选项）。
 * SSH / SFTP 等协议连接不走 HTTP 代理。
 *
 * ## 安全
 *
 * 密码单独用 SecretBox 加密存（同模型 apiKey），读取视图只给 `hasPassword`；密码不拼进
 * 落盘的 url 字段，也不能塞在 url 里（保存前校验直接拒绝，引导填到密码栏）。
 *
 * 本模块只做纯计算与内存态（`setActiveProxy` / `getActiveProxy`）：不依赖 Electron，
 * 服务端、工具包与测试共用。
 */

/** 直连（默认，保持现状）、自动检测或手动代理 */
export const PROXY_MODES = ['direct', 'auto', 'manual'] as const
export type ProxyMode = (typeof PROXY_MODES)[number]

export type ProxyProtocol = 'http' | 'https' | 'socks5'

/** 客户端可见 / 可编辑的代理设置（不含密码） */
export interface ProxySettings {
  mode: ProxyMode
  /** 代理地址（不含凭据），如 `http://127.0.0.1:7890`、`socks5://127.0.0.1:1080` */
  url: string
  username: string
  /** 额外不走代理的主机（逗号 / 空白分隔）；本机回环始终直连 */
  noProxy: string
}

/** 落盘形状：多一个加密后的密码（`enc:v1:` 密文），绝不回传前端 */
export interface StoredProxySettings extends ProxySettings {
  password?: string
}

/** 自动检测到的代理来源 */
export type ProxyAutoSource = 'env' | 'system' | 'none'

/** 自动检测结果（可安全回传前端：`url` 不含凭据） */
export interface ProxyDetection {
  found: boolean
  /** 规范化、无凭据的代理地址；未检测到为空串 */
  url: string
  source: ProxyAutoSource
  /** 界面直接展示的说明（检测失败 / PAC 等） */
  message: string
}

/** 运行时生效配置的输入：设置 + 已解密的密码（只在服务端进程内流转） */
export interface ProxyRuntimeConfig {
  settings: ProxySettings
  password: string
}

/** `GET/POST /api/system/proxy` 的响应 */
export interface ProxySettingsView {
  settings: ProxySettings
  hasPassword: boolean
  /** 自动检测模式下的最新探测结果；其他模式为 null */
  detected?: ProxyDetection | null
}

/** 保存 / 测试时提交的补丁：缺字段 = 保留 */
export interface ProxySettingsPatch {
  mode?: ProxyMode
  url?: string
  username?: string
  noProxy?: string
  /** 新密码：缺省或空串 = 保持原密码；`null` = 清除 */
  password?: string | null
}

/** 代理连通性测试结果 */
export interface ProxyTestResult {
  ok: boolean
  message: string
  latencyMs?: number
}

/** 运行时解析出来的生效配置（密码已解密，只在进程内存里） */
export interface ResolvedProxy {
  protocol: ProxyProtocol
  /** 规范化的主机名（IPv6 保留方括号） */
  hostname: string
  port: number
  /** 不含凭据的规范化地址，如 `http://127.0.0.1:7890` / `socks5://127.0.0.1:1080` */
  server: string
  username: string
  password: string
  /** 完整绕过清单（已含默认回环项） */
  bypass: string[]
}

/** 全局代理同时供内置浏览器使用，不能接受 Chromium 无法使用的认证 SOCKS5。 */
export function browserProxyCompatibilityError(protocol: ProxyProtocol, hasCredentials: boolean): string | null {
  return protocol === 'socks5' && hasCredentials
    ? '内置浏览器不支持需要用户名或密码的 SOCKS5 代理，请改用 HTTP(S) 代理或无认证 SOCKS5 代理'
    : null
}

/** Playwright `proxy` launch 选项的形状（不直接 import playwright，避免工具包循环依赖） */
export interface PlaywrightProxyOption {
  server: string
  bypass?: string
  username?: string
  password?: string
}

export const DEFAULT_PROXY_SETTINGS: ProxySettings = {
  mode: 'direct',
  url: '',
  username: '',
  noProxy: ''
}

/** 始终直连的本机回环（避免本地 MCP / 容器网关 / CDP 端口被代理绕进去） */
export const DEFAULT_PROXY_BYPASS = ['localhost', '127.0.0.1', '::1'] as const

const PROXY_PROTOCOL_PORTS: Record<ProxyProtocol, number> = {
  http: 80,
  https: 443,
  socks5: 1080
}

/** 注入 / 还原子进程环境变量的键名（大小写都设，兼容 curl / git / npm / Node） */
export const PROXY_ENV_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy',
  'NODE_USE_ENV_PROXY'
] as const

export type ProxyEnvKey = (typeof PROXY_ENV_KEYS)[number]

export interface ParsedProxyUrl {
  protocol: ProxyProtocol
  hostname: string
  port: number
  server: string
}

export type ProxyUrlParseResult =
  | { ok: true; value: ParsedProxyUrl }
  | { ok: false; error: string }

/**
 * 解析并规范化代理地址。
 *
 * - 只接受 `http://` / `https://` / `socks5://`（`socks://` 与 `socks5h://` 按 socks5 归一化）；
 * - 地址里不能带账号密码（凭据必须走密码栏，才能加密落盘）；
 * - 不允许路径 / 查询串，端口缺省按协议补全（80 / 443 / 1080）。
 */
export function parseProxyUrl(raw: string): ProxyUrlParseResult {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { ok: false, error: '请填写代理地址' }
  if (text.length > 2048) return { ok: false, error: '代理地址过长' }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return {
      ok: false,
      error: '代理地址格式不正确，示例：http://127.0.0.1:7890 或 socks5://127.0.0.1:1080'
    }
  }
  const rawProtocol = url.protocol.toLowerCase()
  let protocol: ProxyProtocol
  if (rawProtocol === 'http:' || rawProtocol === 'https:') {
    protocol = rawProtocol.slice(0, -1) as ProxyProtocol
  } else if (rawProtocol === 'socks5:' || rawProtocol === 'socks5h:' || rawProtocol === 'socks:') {
    protocol = 'socks5'
  } else {
    return { ok: false, error: '代理协议只支持 http://、https://、socks5://' }
  }
  if (url.username || url.password) {
    return { ok: false, error: '代理地址里不能带账号密码，请填在用户名和密码栏' }
  }
  if (!url.hostname) return { ok: false, error: '代理地址缺少主机名' }
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) {
    return { ok: false, error: '代理地址只填协议、主机和端口，不要带路径或参数' }
  }
  const port = url.port ? Number(url.port) : PROXY_PROTOCOL_PORTS[protocol]
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: '代理端口必须是 1–65535 的整数' }
  }
  const hostname = url.hostname.toLowerCase()
  return {
    ok: true,
    value: { protocol, hostname, port, server: `${protocol}://${hostname}:${port}` }
  }
}

/** 解析用户的绕过清单：逗号 / 空白 / 分号分隔，小写去重，去误填的协议前缀 */
export function parseBypassList(raw: string): string[] {
  if (typeof raw !== 'string') return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const piece of raw.split(/[\s,;]+/)) {
    let item = piece.trim().toLowerCase().replace(/\/+$/, '')
    if (!item || item.length > 260) continue
    item = item.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')
    if (!item || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= 200) break
  }
  return out
}

/** 绕过清单的落盘 / 展示形态（逗号 + 空格分隔） */
export function normalizeBypassList(raw: unknown): string {
  return typeof raw === 'string' ? parseBypassList(raw).join(', ') : ''
}

/** 完整绕过清单：默认回环 + 用户额外配置 */
export function proxyBypassEntries(noProxy: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of [...DEFAULT_PROXY_BYPASS, ...parseBypassList(noProxy)]) {
    const key = item.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function stripHost(hostname: string): string {
  let host = typeof hostname === 'string' ? hostname.trim().toLowerCase().replace(/\.$/, '') : ''
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  return host
}

/** 本机回环地址（始终直连） */
export function isLoopbackHost(hostname: string): boolean {
  const host = stripHost(hostname)
  if (!host) return false
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '::1' || host === '::' || host === '0:0:0:0:0:0:0:1') return true
  if (host === '0.0.0.0') return true
  return /^127(?:\.\d{1,3}){3}$/.test(host)
}

/** 去掉条目里的端口（IPv6 字面量保留方括号内的整体） */
function entryHostOnly(entry: string): string {
  if (entry.startsWith('[')) {
    const end = entry.indexOf(']')
    return end > 0 ? entry.slice(0, end + 1) : entry
  }
  const first = entry.indexOf(':')
  return first > 0 && first === entry.lastIndexOf(':') ? entry.slice(0, first) : entry
}

/**
 * 某个目标主机是否应绕过代理。
 *
 * 规则与常见 `NO_PROXY` 一致：`*` 全部绕过；`example.com` / `.example.com` / `*.example.com`
 * 匹配自身与子域名；`localhost` 与 127/8、::1、0.0.0.0 始终绕过。
 */
export function shouldBypassProxy(hostname: string, noProxy: string): boolean {
  const host = stripHost(hostname)
  if (!host) return false
  if (isLoopbackHost(host)) return true
  for (const rawEntry of parseBypassList(noProxy)) {
    if (rawEntry === '*') return true
    let entry = stripHost(entryHostOnly(rawEntry))
    if (!entry) continue
    if (entry.startsWith('*.')) entry = entry.slice(2)
    else if (entry.startsWith('.')) entry = entry.slice(1)
    if (!entry) continue
    if (entry === 'localhost' || entry.endsWith('.localhost')) {
      if (isLoopbackHost(host) || host === 'localhost' || host.endsWith('.localhost')) return true
    }
    if (host === entry || host.endsWith(`.${entry}`)) return true
  }
  return false
}

/** 收敛落盘 / 读盘形状：不合法 / 缺字段一律回落（不抛错） */
export function normalizeProxySettings(value: unknown): StoredProxySettings {
  const raw = (value && typeof value === 'object' ? value : {}) as {
    mode?: unknown
    url?: unknown
    username?: unknown
    noProxy?: unknown
    password?: unknown
  }
  const mode: ProxyMode = raw.mode === 'manual' ? 'manual' : raw.mode === 'auto' ? 'auto' : 'direct'
  const url = typeof raw.url === 'string' ? raw.url.trim().slice(0, 2048) : ''
  const username = typeof raw.username === 'string' ? raw.username.trim().slice(0, 256) : ''
  const noProxy = normalizeBypassList(raw.noProxy)
  const password = typeof raw.password === 'string' && raw.password ? raw.password : undefined
  const parsed = parseProxyUrl(url)
  // 手动代理但地址无效（盘上被手改坏）→ 回落直连，避免出一个半残配置
  if (mode === 'manual' && !parsed.ok) return { ...DEFAULT_PROXY_SETTINGS }
  return {
    mode,
    url: parsed.ok ? parsed.value.server : '',
    username,
    noProxy,
    ...(password ? { password } : {})
  }
}

/** 把设置 + 明文密码解析成运行时生效配置；直连 / 地址无效返回 null */
export function resolveProxyConfig(settings: ProxySettings, password = ''): ResolvedProxy | null {
  if (settings.mode !== 'manual') return null
  const parsed = parseProxyUrl(settings.url)
  if (!parsed.ok) return null
  const { protocol, hostname, port, server } = parsed.value
  return {
    protocol,
    hostname,
    port,
    server,
    username: settings.username.trim(),
    password: password ?? '',
    bypass: proxyBypassEntries(settings.noProxy)
  }
}

/** 带凭据、给子进程环境变量用的代理 URL（socks5 输出 socks5h，让代理端做 DNS 解析） */
export function proxyUrlForEnv(resolved: ResolvedProxy): string {
  const scheme = resolved.protocol === 'socks5' ? 'socks5h' : resolved.protocol
  const auth =
    resolved.username || resolved.password
      ? `${encodeURIComponent(resolved.username)}:${encodeURIComponent(resolved.password)}@`
      : ''
  return `${scheme}://${auth}${resolved.hostname}:${resolved.port}`
}

/** 子进程代理环境变量；直连时所有键为 undefined（由调用方还原 / 删除） */
export function buildProxyEnv(resolved: ResolvedProxy | null): Record<ProxyEnvKey, string | undefined> {
  if (!resolved) {
    return Object.fromEntries(PROXY_ENV_KEYS.map((key) => [key, undefined])) as Record<
      ProxyEnvKey,
      string | undefined
    >
  }
  const url = proxyUrlForEnv(resolved)
  const noProxy = resolved.bypass.join(',')
  return {
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    ALL_PROXY: url,
    NO_PROXY: noProxy,
    http_proxy: url,
    https_proxy: url,
    all_proxy: url,
    no_proxy: noProxy,
    // Node 24+ 的 fetch / http 会读取环境变量代理；老版本忽略该变量即可
    NODE_USE_ENV_PROXY: '1'
  }
}

/** Playwright `proxy` launch 选项；直连返回 undefined */
export function playwrightProxyOption(resolved: ResolvedProxy | null): PlaywrightProxyOption | undefined {
  if (!resolved) return undefined
  const error = browserProxyCompatibilityError(resolved.protocol, Boolean(resolved.username || resolved.password))
  if (error) throw new Error(error)
  const entries: string[] = []
  const seen = new Set<string>()
  for (const item of resolved.bypass) {
    const mapped = item === '::1' || item === '[::1]' ? '[::1]' : item
    if (seen.has(mapped)) continue
    seen.add(mapped)
    entries.push(mapped)
  }
  if (!seen.has('<local>')) entries.push('<local>')
  return {
    server: `${resolved.protocol}://${resolved.hostname}:${resolved.port}`,
    bypass: entries.join(','),
    ...(resolved.username || resolved.password
      ? { username: resolved.username, password: resolved.password }
      : {})
  }
}

/** 把文本里可能出现的凭据打码（错误提示 / 日志用） */
export function redactProxyText(text: string, secrets: Array<string | undefined> = []): string {
  let out = text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1***@')
  for (const secret of secrets) {
    if (!secret || secret.length < 2) continue
    out = out.split(secret).join('***')
    const encoded = encodeURIComponent(secret)
    if (encoded !== secret) out = out.split(encoded).join('***')
  }
  return out
}

// ---------- 进程内生效快照（服务端写入，工具包 / Playwright 读取） ----------

let activeProxy: ResolvedProxy | null = null

export function setActiveProxy(resolved: ResolvedProxy | null): void {
  activeProxy = resolved
}

export function getActiveProxy(): ResolvedProxy | null {
  return activeProxy
}
