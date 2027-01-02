/**
 * 出站网络代理的运行时接线（服务端进程内唯一一份）。
 *
 * ## 为什么在 server 进程里统一接管
 *
 * AI 模型（`packages/agent` 的 `debugHttpFetch`）、上游模型探测、`web_fetch`、MCP HTTP/SSE、
 * OAuth 等全部走 Node 的全局 `fetch`（undici）。把 `setGlobalDispatcher` 换成按目标主机
 * 选择代理 / 直连的 Dispatcher 后，这些调用方一行都不用改，且保存设置后**热切换**即可生效。
 *
 * ## 命令行与内置浏览器
 *
 * - 命令行：把 `HTTP(S)_PROXY` / `ALL_PROXY` / `NO_PROXY`（大小写都设）与 `NODE_USE_ENV_PROXY`
 *   写进 `process.env`，子进程默认继承（Agent 的 shell 命令、终端、插件隔离进程、MCP stdio、
 *   `npx` 等），Node 24+ 的 fetch 也会读环境变量代理；
 * - 浏览器：把当前生效配置记进 `@fizz/workspace/proxy` 的进程内快照，Playwright 启动时读它
 *   并在 launch 选项里带上 `proxy`（Chromium 不认环境变量代理）。
 *
 * ## 回环始终直连
 *
 * 本地 MCP / 容器网关 / Playwright CDP 端点都在 `127.0.0.1`，必须绕过代理，否则配了代理后
 * 这些功能会立刻不可用。
 *
 * 密码只出现在内存与子进程环境变量里；日志与错误信息一律经 `redactProxyText` 打码。
 */
import {
  Dispatcher,
  ProxyAgent,
  Socks5ProxyAgent,
  fetch as undiciFetch,
  getGlobalDispatcher,
  setGlobalDispatcher
} from 'undici'
import {
  PROXY_ENV_KEYS,
  buildProxyEnv,
  redactProxyText,
  resolveProxyConfig,
  setActiveProxy,
  shouldBypassProxy,
  type ProxyDetection,
  type ProxyRuntimeConfig,
  type ProxyTestResult,
  type ResolvedProxy
} from '@fizz/workspace/proxy'
import { detectAutoProxy } from '@fizz/workspace/proxy-detect'

/** 代理连通性测试目标：返回 204 / 200 的轻量地址 */
const PROXY_TEST_URL = 'https://www.cloudflare.com/cdn-cgi/trace'

/**
 * 按目标主机在「代理 / 直连」之间分派的 Dispatcher。
 *
 * 自己实现一层而不用 `ProxyAgent` 直接设全局，是因为本地回环必须绕过代理；直连走原始
 * 全局 Dispatcher（不把它的连接池关掉），关闭时也只关自己持有的代理连接池。
 */
export class BypassDispatcher extends Dispatcher {
  constructor(
    private readonly proxy: Dispatcher,
    private readonly direct: Dispatcher,
    private readonly bypass: (hostname: string) => boolean
  ) {
    super()
  }

  private target(opts: Parameters<Dispatcher['dispatch']>[0]): Dispatcher {
    let hostname = ''
    try {
      const origin = opts.origin
      const href =
        typeof origin === 'string' ? origin : origin instanceof URL ? origin.href : String(origin)
      hostname = new URL(href).hostname
    } catch {
      hostname = ''
    }
    return hostname && this.bypass(hostname) ? this.direct : this.proxy
  }

  dispatch(...args: Parameters<Dispatcher['dispatch']>): boolean {
    const [opts, handler] = args
    return this.target(opts).dispatch(opts, handler)
  }

  close(callback: () => void): void
  close(): Promise<void>
  close(callback?: () => void): Promise<void> | void {
    const done = this.proxy.close().then(() => undefined)
    if (callback) {
      void done.then(callback)
      return
    }
    return done
  }

  destroy(err: Error | null, callback: () => void): void
  destroy(callback: () => void): void
  destroy(err: Error | null): Promise<void>
  destroy(): Promise<void>
  destroy(
    errOrCallback?: Error | null | (() => void),
    maybeCallback?: () => void
  ): Promise<void> | void {
    let err: Error | null = null
    let callback: (() => void) | undefined
    if (typeof errOrCallback === 'function') callback = errOrCallback
    else {
      err = errOrCallback ?? null
      callback = maybeCallback
    }
    const done = this.proxy.destroy(err).then(() => undefined)
    if (callback) {
      void done.then(callback)
      return
    }
    return done
  }
}

export interface ProxyDispatcherFactories {
  http: (resolved: ResolvedProxy) => Dispatcher
  socks: (resolved: ResolvedProxy) => Dispatcher
}

/** HTTP(S) 代理：凭据以 `Proxy-Authorization` 由 ProxyAgent 处理（不拼进 uri 以免进日志） */
function createHttpProxy(resolved: ResolvedProxy): Dispatcher {
  const token =
    resolved.username || resolved.password
      ? `Basic ${Buffer.from(`${resolved.username}:${resolved.password}`).toString('base64')}`
      : undefined
  return new ProxyAgent({ uri: resolved.server, ...(token ? { token } : {}) })
}

/** SOCKS5 代理：账号密码走独立的 username / password 选项 */
function createSocksProxy(resolved: ResolvedProxy): Dispatcher {
  return new Socks5ProxyAgent(resolved.server, {
    ...(resolved.username ? { username: resolved.username } : {}),
    ...(resolved.password ? { password: resolved.password } : {})
  })
}

/** 按协议创建底层代理 Dispatcher（单测可注入假工厂，避免真实网络） */
export function createProxyDispatcher(
  resolved: ResolvedProxy,
  factories: ProxyDispatcherFactories = { http: createHttpProxy, socks: createSocksProxy }
): Dispatcher {
  return resolved.protocol === 'socks5' ? factories.socks(resolved) : factories.http(resolved)
}

// 原始环境变量快照：第一次改环境变量前记下，切回直连时原样还原
const originalEnv: Record<string, string | undefined> = {}
for (const key of PROXY_ENV_KEYS) originalEnv[key] = process.env[key]

let baseDispatcher: Dispatcher | null = null
/** 当前生效的代理（key 为配置指纹；直连时 key 为空串） */
let active: { key: string; dispatcher: Dispatcher | null } = { key: '', dispatcher: null }
/** 自动检测模式最近一次探测结果（给设置页回显用；其他模式为 null） */
let activeDetection: ProxyDetection | null = null

/**
 * 把「设置 + 密码」解析成运行时生效配置：直连 → null，手动 → 直接收敛，
 * 自动检测 → 走 `detectAutoProxy`（环境变量优先，其次系统代理）。
 */
export function resolveProxyRuntime(config: ProxyRuntimeConfig): {
  resolved: ResolvedProxy | null
  detection: ProxyDetection | null
} {
  if (config.settings.mode === 'direct') return { resolved: null, detection: null }
  if (config.settings.mode === 'manual') {
    return { resolved: resolveProxyConfig(config.settings, config.password), detection: null }
  }
  const auto = detectAutoProxy({ env: originalEnv })
  return { resolved: auto.resolved, detection: auto.detection }
}

/** 重新预览自动检测结果（不应用、不改全局网络状态） */
export function previewAutoProxyDetection(): ProxyDetection {
  return detectAutoProxy({ env: originalEnv }).detection
}

/** 当前生效配置里的自动检测结果（POST 保存后给设置页回显） */
export function getAutoProxyDetection(): ProxyDetection | null {
  return activeDetection
}

function ensureBaseDispatcher(): Dispatcher {
  if (!baseDispatcher) baseDispatcher = getGlobalDispatcher()
  return baseDispatcher
}

function restoreEnv(): void {
  for (const key of PROXY_ENV_KEYS) {
    const value = originalEnv[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

function applyEnv(resolved: ResolvedProxy): void {
  const env = buildProxyEnv(resolved)
  for (const key of PROXY_ENV_KEYS) {
    const value = env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

function previousKey(resolved: ResolvedProxy | null): string {
  if (!resolved) return ''
  // 指纹只用于判断「配置有没有变」；不进日志、不落盘
  return JSON.stringify([
    resolved.server,
    resolved.username,
    resolved.password,
    resolved.bypass.join(',')
  ])
}

function closeLater(dispatcher: Dispatcher | null): void {
  if (!dispatcher) return
  void dispatcher.close().catch(() => dispatcher.destroy().catch(() => undefined))
}

/**
 * 把当前代理配置应用到进程（幂等：配置没变且未指定 force 时什么都不做）。
 *
 * - 直连 / 自动检测未命中：还原全局 Dispatcher 与环境变量；
 * - 手动 / 自动检测命中 / 直连：换全局 Dispatcher（回环 / 绕过清单直连），写子进程环境变量，
 *   并更新进程内快照供 Playwright 读取。旧代理连接池在后台关闭，不阻塞保存接口返回。
 */
export function configureOutboundProxy(
  config: ProxyRuntimeConfig,
  options: { force?: boolean } = {}
): void {
  const { resolved, detection } = resolveProxyRuntime(config)
  const key = previousKey(resolved)
  activeDetection = detection
  if (key === active.key && !options.force) return
  const base = ensureBaseDispatcher()
  const previous = active
  if (!resolved) {
    setGlobalDispatcher(base)
    setActiveProxy(null)
    restoreEnv()
    active = { key: '', dispatcher: null }
    closeLater(previous.dispatcher)
    if (key !== previous.key || options.force) {
      console.log(
        config.settings.mode === 'auto'
          ? `[proxy] 自动检测：${detection?.message ?? '使用直连'}`
          : '[proxy] 出站代理已关闭，使用直连'
      )
    }
    return
  }
  let proxy: Dispatcher
  try {
    proxy = createProxyDispatcher(resolved)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.warn('[proxy] 创建代理客户端失败，保持直连：', redactProxyText(reason, [resolved.password]))
    activeDetection = null
    setGlobalDispatcher(base)
    setActiveProxy(null)
    restoreEnv()
    active = { key: '', dispatcher: null }
    closeLater(previous.dispatcher)
    return
  }
  const noProxy = resolved.bypass.join(',')
  const wrapper = new BypassDispatcher(proxy, base, (hostname) => shouldBypassProxy(hostname, noProxy))
  setGlobalDispatcher(wrapper)
  setActiveProxy(resolved)
  applyEnv(resolved)
  active = { key, dispatcher: wrapper }
  closeLater(previous.dispatcher)
  console.log(
    `[proxy] 出站代理已启用：${resolved.server}${detection ? '（自动检测）' : ''}（绕过 ${resolved.bypass.length} 项）`
  )
}

/** 测试给定代理配置能否连通（使用独立 Dispatcher，不改全局状态） */
export async function testOutboundProxy(
  resolved: ResolvedProxy,
  url: string = PROXY_TEST_URL
): Promise<ProxyTestResult> {
  const started = Date.now()
  let dispatcher: Dispatcher | null = null
  try {
    dispatcher = createProxyDispatcher(resolved)
    const res = await undiciFetch(url, {
      dispatcher,
      signal: AbortSignal.timeout(10_000)
    })
    void res.body?.cancel?.().catch(() => undefined)
    const latencyMs = Date.now() - started
    if (res.status >= 200 && res.status < 400) {
      return { ok: true, message: '代理连接正常', latencyMs }
    }
    return { ok: false, message: `代理连接异常：HTTP ${res.status}`, latencyMs }
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    const raw =
      name === 'TimeoutError' || name === 'AbortError'
        ? '连接超时'
        : err instanceof Error
          ? err.message
          : String(err)
    return {
      ok: false,
      message: redactProxyText(raw, [resolved.password, resolved.username])
    }
  } finally {
    if (dispatcher) closeLater(dispatcher)
  }
}
