/**
 * MCP OAuth 授权编排（服务端）：
 * - 把 `@fizz/mcp` 的纯 OAuth 流程接到 workspace 的加密存储上；
 * - 生成 redirect_uri（优先 `FIZZ_PUBLIC_BASE_URL`，其次请求的 Host / 反代头；
 *   桌面端进程内请求是 `http://fizz.local`，此时按需起一个仅 127.0.0.1 的回环回调监听）；
 * - 回调校验 state、换 token、写回状态；
 * - 给运行中连接（对话轮 / 工具探测）按配置造 authProvider（非交互，缺 token 直接报授权）。
 */
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { McpOAuthStartResult } from '@fizz/contracts/agent-api'
import {
  completeMcpOAuth,
  createMcpOAuthProvider,
  startMcpOAuth,
  type McpOAuthProvider
} from '@fizz/mcp'
import {
  isStdioMcpServer,
  normalizeMcpAuthMode,
  type McpServerConfig
} from '@fizz/mcp/types'
import { domain } from './state'

export const MCP_OAUTH_CALLBACK_PATH = '/api/mcp/oauth/callback'

/** 授权发起后多久内回调仍然有效（超时按失效处理，需要重新发起） */
const PENDING_TTL_MS = 15 * 60 * 1000

export interface McpOAuthCallbackOutcome {
  ok: boolean
  title: string
  message: string
}

function firstForwarded(value: string | null): string | undefined {
  const first = value?.split(',')[0]?.trim()
  return first || undefined
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

/**
 * 授权成功后回调页用来唤起桌面端的自定义协议。
 * 浏览器对自定义协议会弹原生的「打开 Fizz？」确认框（脚本无法绕过，这是浏览器行为），
 * 用户确认后系统把 `fizz://open` 交给已注册协议的 Fizz 桌面端（见 apps/desktop/src/main/index.ts）。
 */
const FIZZ_APP_PROTOCOL_URL = 'fizz://open'

/** 回调页是否由桌面端进程内服务提供（只有桌面端才自动弹「打开 Fizz」） */
function isServedByDesktopApp(): boolean {
  return Boolean((process.versions as Record<string, string | undefined>).electron)
}

/** 浏览器回调页（独立 HTML，不依赖前端路由） */
export function mcpOAuthCallbackHtml(outcome: McpOAuthCallbackOutcome): string {
  const title = escapeHtml(outcome.title)
  const message = escapeHtml(outcome.message)
  // 成功页：仅当回调页由桌面端进程内服务提供时，才给出「打开 Fizz」按钮并自动触发一次
  // 自定义协议跳转（浏览器会弹原生确认框）；网页端部署时没有可唤起的本地桌面端，
  // 整块都不渲染，只保留成功提示。
  const openAppBlock =
    outcome.ok && isServedByDesktopApp()
      ? `<a class="btn" id="open-fizz" href="${FIZZ_APP_PROTOCOL_URL}">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>
  <span>打开 Fizz</span>
</a>
<p class="hint">没有弹出「打开 Fizz」提示？点击上方按钮即可。</p>
<script>
setTimeout(function () {
  try {
    window.location.href = '${FIZZ_APP_PROTOCOL_URL}';
  } catch (e) {}
}, 400);
</script>`
      : ''
  const icon = outcome.ok
    ? `<div class="badge badge-ok" aria-hidden="true">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
</div>`
    : `<div class="badge badge-err" aria-hidden="true">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
</div>`
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Fizz</title>
<style>
  :root{
    --bg:#f4f6fb;
    --bg-glow-1:rgba(99,102,241,.14);
    --bg-glow-2:rgba(16,185,129,.12);
    --card:#ffffff;
    --card-border:rgba(15,23,42,.08);
    --text:#0f172a;
    --muted:#64748b;
    --faint:#94a3b8;
    --btn-bg:#0f172a;
    --btn-bg-hover:#1e293b;
    --btn-text:#ffffff;
    --ok:#10b981;
    --err:#ef4444;
    --shadow:0 1px 2px rgba(15,23,42,.04),0 24px 48px -16px rgba(15,23,42,.18);
  }
  @media (prefers-color-scheme: dark){
    :root{
      --bg:#0b0f19;
      --bg-glow-1:rgba(99,102,241,.22);
      --bg-glow-2:rgba(16,185,129,.14);
      --card:#111827;
      --card-border:rgba(255,255,255,.08);
      --text:#f8fafc;
      --muted:#94a3b8;
      --faint:#64748b;
      --btn-bg:#f8fafc;
      --btn-bg-hover:#e2e8f0;
      --btn-text:#0f172a;
      --shadow:0 1px 2px rgba(0,0,0,.3),0 24px 48px -16px rgba(0,0,0,.6);
    }
  }
  *{box-sizing:border-box}
  html,body{height:100%}
  body{
    margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    padding:24px;
    font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
    color:var(--text);
    background:
      radial-gradient(680px 420px at 18% 8%, var(--bg-glow-1), transparent 62%),
      radial-gradient(620px 420px at 88% 92%, var(--bg-glow-2), transparent 60%),
      var(--bg);
    -webkit-font-smoothing:antialiased;
  }
  main{
    width:100%;max-width:400px;
    padding:36px 32px 28px;
    border-radius:24px;
    background:var(--card);
    border:1px solid var(--card-border);
    box-shadow:var(--shadow);
    text-align:center;
    animation:rise .32s cubic-bezier(.2,.7,.2,1) both;
  }
  @keyframes rise{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:none}}
  .badge{
    width:60px;height:60px;margin:0 auto 20px;border-radius:50%;
    display:flex;align-items:center;justify-content:center;color:#fff;
  }
  .badge svg{width:28px;height:28px}
  .badge-ok{
    background:linear-gradient(135deg,#34d399,#10b981);
    box-shadow:0 10px 24px -8px rgba(16,185,129,.55);
  }
  .badge-err{
    background:linear-gradient(135deg,#f87171,#ef4444);
    box-shadow:0 10px 24px -8px rgba(239,68,68,.5);
  }
  h1{margin:0 0 8px;font-size:20px;font-weight:650;letter-spacing:-.01em;line-height:1.3}
  .msg{margin:0;font-size:14px;line-height:1.7;color:var(--muted);word-break:break-word}
  .btn{
    margin-top:24px;
    display:inline-flex;align-items:center;justify-content:center;gap:8px;
    width:100%;height:46px;border-radius:12px;
    background:var(--btn-bg);color:var(--btn-text);
    font-size:14.5px;font-weight:600;text-decoration:none;
    transition:background .15s ease,transform .1s ease,box-shadow .15s ease;
    box-shadow:0 8px 20px -10px rgba(15,23,42,.45);
  }
  .btn svg{width:16px;height:16px;flex-shrink:0}
  .btn:hover{background:var(--btn-bg-hover)}
  .btn:active{transform:scale(.985)}
  .btn:focus-visible{outline:2px solid #6366f1;outline-offset:2px}
  .hint{margin:12px 0 0;font-size:12.5px;line-height:1.6;color:var(--faint)}
  .brand{margin-top:22px;font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);opacity:.8}
</style>
</head>
<body>
<main>
${icon}
<h1>${title}</h1>
<p class="msg">${message}</p>
${openAppBlock}
<div class="brand">Fizz · MCP</div>
</main>
</body>
</html>`
}

function clearPendingForState(state: string): void {
  const found = domain.findMcpOAuthPendingByState(state)
  if (found) domain.clearMcpOAuthPending(found.serverId)
}

/** 处理授权服务器回调（主 server 路由与桌面回环监听共用） */
export async function completeMcpOAuthFromCallback(
  params: URLSearchParams
): Promise<McpOAuthCallbackOutcome> {
  const state = params.get('state')?.trim() ?? ''
  const oauthError = params.get('error')?.trim()
  const oauthErrorDescription = params.get('error_description')?.trim()
  if (oauthError) {
    if (state) clearPendingForState(state)
    return {
      ok: false,
      title: '授权未完成',
      message: oauthErrorDescription || oauthError
    }
  }
  const code = params.get('code')?.trim() ?? ''
  if (!state || !code) {
    return { ok: false, title: '授权失败', message: '回调缺少 state 或 code' }
  }
  const found = domain.findMcpOAuthPendingByState(state)
  if (!found) {
    return {
      ok: false,
      title: '授权已失效',
      message: '没有找到对应的授权请求，请回到 设置 → MCP 重新点击「去授权」。'
    }
  }
  const { serverId } = found
  if (Date.now() - found.pending.startedAt > PENDING_TTL_MS) {
    domain.clearMcpOAuthPending(serverId)
    return {
      ok: false,
      title: '授权已过期',
      message: '请回到 设置 → MCP 重新点击「去授权」。'
    }
  }
  const server = domain.listMcpServers().find((s) => s.id === serverId)
  if (!server?.url?.trim() || normalizeMcpAuthMode(server.auth) !== 'oauth' || isStdioMcpServer(server)) {
    domain.clearMcpOAuthPending(serverId)
    return { ok: false, title: '授权失败', message: '这个 MCP server 的配置不存在或已关闭 OAuth。' }
  }
  try {
    await completeMcpOAuth({
      serverUrl: server.url.trim(),
      storage: domain.mcpOAuthStorage(serverId),
      redirectUrl: found.pending.redirectUrl,
      authorizationCode: code
    })
    domain.clearMcpOAuthPending(serverId)
    return {
      ok: true,
      title: '授权成功',
      message: '可以关闭此页面，回到 Fizz 继续使用这个 MCP server。'
    }
  } catch (err) {
    domain.clearMcpOAuthPending(serverId)
    return {
      ok: false,
      title: '授权失败',
      message: err instanceof Error ? err.message : String(err)
    }
  }
}

// ---------- 桌面端回环回调监听（进程内请求没有真实可访问端口） ----------

let loopbackBase: string | null = null
let loopbackStarting: Promise<string> | null = null

function ensureLoopbackCallbackUrl(): Promise<string> {
  if (loopbackBase) return Promise.resolve(`${loopbackBase}${MCP_OAUTH_CALLBACK_PATH}`)
  if (loopbackStarting) return loopbackStarting
  loopbackStarting = new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (reqUrl.pathname !== MCP_OAUTH_CALLBACK_PATH) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
      void completeMcpOAuthFromCallback(reqUrl.searchParams)
        .then((outcome) => {
          res.writeHead(outcome.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' })
          res.end(mcpOAuthCallbackHtml(outcome))
        })
        .catch((err: unknown) => {
          const outcome: McpOAuthCallbackOutcome = {
            ok: false,
            title: '授权失败',
            message: err instanceof Error ? err.message : String(err)
          }
          res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' })
          res.end(mcpOAuthCallbackHtml(outcome))
        })
    })
    server.once('error', (err) => {
      loopbackStarting = null
      reject(err)
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo | null
      if (!address || typeof address === 'string') {
        server.close()
        loopbackStarting = null
        reject(new Error('无法创建本地 OAuth 回调监听'))
        return
      }
      loopbackBase = `http://127.0.0.1:${address.port}`
      server.unref()
      resolve(`${loopbackBase}${MCP_OAUTH_CALLBACK_PATH}`)
    })
  })
  return loopbackStarting
}

/**
 * 解析本次授权的 redirect_uri：
 * - `FIZZ_PUBLIC_BASE_URL` 显式指定（反代 / 容器部署推荐）；
 * - 否则用请求的协议 + Host（支持 X-Forwarded-* 反代头）；
 * - 桌面端进程内请求 host 是 `fizz.local`（浏览器不可达），起本地回环监听接收回调。
 */
export async function resolveMcpOAuthRedirectUrl(request: Request): Promise<string> {
  const envBase = (process.env.FIZZ_PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '')
  if (envBase) {
    if (!/^https?:\/\//i.test(envBase)) {
      throw new Error('FIZZ_PUBLIC_BASE_URL 必须是 http(s) 地址')
    }
    return `${envBase}${MCP_OAUTH_CALLBACK_PATH}`
  }
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    url = new URL('http://fizz.local/')
  }
  if (url.host === 'fizz.local') return ensureLoopbackCallbackUrl()
  const host = firstForwarded(request.headers.get('x-forwarded-host')) ?? url.host
  if (!host) return ensureLoopbackCallbackUrl()
  const proto =
    firstForwarded(request.headers.get('x-forwarded-proto')) ?? url.protocol.replace(/:$/, '')
  return `${proto}://${host}${MCP_OAUTH_CALLBACK_PATH}`
}

// ---------- 运行中连接用的 authProvider ----------

/**
 * 给 `@fizz/mcp` 的连接 / 探测传入的 authProvider（非交互）：
 * 有 token 就直接用、过期由 SDK 自动刷新并写回；没有 token 或刷新失败抛
 * `McpOAuthRequiredError`（并标记 needsReauth），绝不在一轮对话里偷偷发起注册 / 授权。
 */
export function mcpOAuthProviderFor(server: McpServerConfig): McpOAuthProvider | undefined {
  if (isStdioMcpServer(server) || normalizeMcpAuthMode(server.auth) !== 'oauth') return undefined
  const serverId = server.id
  return createMcpOAuthProvider({
    storage: domain.mcpOAuthStorage(serverId),
    redirectUrl:
      domain.getMcpOAuthPending(serverId)?.redirectUrl ?? `http://127.0.0.1${MCP_OAUTH_CALLBACK_PATH}`,
    interactive: false,
    onAuthRequired: () => domain.markMcpOAuthNeedsReauth(serverId)
  })
}

/** 设置页发起授权：已授权且不强制 → 直接返回；否则返回浏览器授权链接 */
export async function startMcpOAuthFlow(
  server: McpServerConfig,
  request: Request,
  force: boolean
): Promise<McpOAuthStartResult> {
  if (isStdioMcpServer(server) || normalizeMcpAuthMode(server.auth) !== 'oauth') {
    throw new Error('该 MCP server 不支持 OAuth 授权（请选择 http / sse 并启用 OAuth）')
  }
  const serverUrl = server.url?.trim() ?? ''
  if (!serverUrl) throw new Error('服务地址必须填写后才能发起授权')
  const redirectUrl = await resolveMcpOAuthRedirectUrl(request)
  if (!force && domain.getMcpOAuthStatus(server.id).authorized) {
    return { authorized: true }
  }
  domain.ensureMcpOAuthRedirect(server.id, redirectUrl)
  // 每次发起授权都丢掉上一次缓存的 discovery 元数据，强制重新发现：SDK 有缓存时不会
  // 再看服务端当前返回的元数据，服务端补上 DCR 端点后「重新授权」仍会复用旧错误
  domain.clearMcpOAuthDiscovery(server.id)
  if (force) domain.clearMcpOAuthTokens(server.id)
  const state = randomBytes(24).toString('hex')
  domain.saveMcpOAuthPending(server.id, { state, redirectUrl, startedAt: Date.now() })
  try {
    const result = await startMcpOAuth({
      serverUrl,
      storage: domain.mcpOAuthStorage(server.id),
      redirectUrl,
      state
    })
    if (result.authorized) {
      domain.clearMcpOAuthPending(server.id)
      return { authorized: true }
    }
    if (!result.authorizationUrl) throw new Error('OAuth 授权服务器未返回授权链接')
    return { authorized: false, authorizationUrl: result.authorizationUrl }
  } catch (err) {
    domain.clearMcpOAuthPending(server.id)
    throw err
  }
}
