/**
 * 服务端媒体地址的「可显示化」。
 *
 * web：相对 url 同源直用（/api/uploads 与 /api/screenshots 都在公开白名单里，
 * `<img>` 带不了鉴权头也不是问题）。desktop：渲染进程没有 HTTP 端口，`<img src>`
 * 够不着进程内服务端 —— 走 IPC 桥 fetch 成 blob 再造 objectURL（`fetchWorkspaceMedia`
 * 同款先例）。跨源宿主把服务端媒体路径接到配置的地址；外链和自带协议的 URL 原样返回。
 */
import { getAgentHostOrNull, getServerBaseOverride } from '@fizz/agent-client/host'
import { hostFetch, resolveServerUrl } from '@fizz/agent-client/api'

const objectUrlCache = new Map<string, string>()

/** 剪贴板中的服务端路径不能以 Capacitor 页面地址为基准。desktop 保留 file: 基准供 IPC 识别。 */
export function serverMediaBase(): string {
  return getServerBaseOverride() || getAgentHostOrNull()?.loadConnection()?.serverBase || location.href
}

/** 业务层取图片字节：只把本服务端媒体交给宿主，外链 / blob 绝不携带凭据。 */
export async function fetchImageBlob(src: string): Promise<Blob> {
  const host = getAgentHostOrNull()
  const base = new URL(serverMediaBase())
  const url = new URL(src, base)
  // file: 的 origin 同为 null，只有桌面本地 IPC 可接受无主机名的 file: 路径。
  const sameServer = url.protocol === 'file:'
    ? host?.capabilities.localMediaFetch && base.protocol === 'file:' && !url.host && !base.host
    : (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === base.origin
  const own = sameServer &&
    /^\/api\/(?:uploads\/|screenshots\/|chat-images\/|workspaces\/[^/]+\/media(?:\/|$))/.test(url.pathname)
  let res: Response
  if (own) {
    const path = url.pathname + url.search
    const token = host?.loadConnection()?.token
    res = await hostFetch(host?.capabilities.localMediaFetch ? path : resolveServerUrl(
      getServerBaseOverride() || host?.loadConnection()?.serverBase || undefined, path
    ), { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  } else {
    res = await globalThis.fetch(src)
  }
  if (!res.ok) throw new Error(`媒体加载失败（HTTP ${res.status}）`)
  return res.blob()
}

// Match the server screenshot route exactly; never route absolute/external URLs through desktop IPC.
const SCREENSHOT_URL_RE = /^\/api\/screenshots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$/

const CHAT_IMAGE_URL_RE = /^\/api\/chat-images\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|gif)$/

/**
 * 工作区媒体地址（`/api/workspaces/:id/media?path=…`）：要鉴权，`<img src>` 带不了
 * Authorization 头（web 401 / desktop `file:` 根本够不着），与聊天图片一样必须预取成 blob。
 */
const WORKSPACE_MEDIA_URL_RE = /^\/api\/workspaces\/[^/]+\/media(?:\?|$)/

export function needsMarkdownBlob(url: string): boolean {
  return CHAT_IMAGE_URL_RE.test(url) || WORKSPACE_MEDIA_URL_RE.test(url) ||
    (SCREENSHOT_URL_RE.test(url) && !!getAgentHostOrNull()?.capabilities.localMediaFetch)
}

export function resolveServerMediaUrl(url: string): string {
  return /^\/?api\/(?:uploads|screenshots)\//.test(url) || WORKSPACE_MEDIA_URL_RE.test(url)
    ? resolveServerUrl(getServerBaseOverride() ?? undefined, url)
    : url
}

/** The caller owns the returned Blob and any object URL it creates; no screenshot cache is retained here. */
export async function fetchMarkdownBlob(url: string): Promise<Blob> {
  if (CHAT_IMAGE_URL_RE.test(url) || WORKSPACE_MEDIA_URL_RE.test(url)) return fetchImageBlob(url)
  if (!SCREENSHOT_URL_RE.test(url)) throw new Error('Invalid screenshot URL')
  const res = await hostFetch(url)
  if (!res.ok) throw new Error(`Screenshot load failed (HTTP ${res.status})`)
  const blob = await res.blob()
  const ext = url.slice(url.lastIndexOf('.') + 1)
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`
  return blob.type === mime ? blob : new Blob([blob], { type: mime })
}

/** 把服务端相对地址解析成当前宿主下 `<img>` 可直接用的 src */
export async function loadMediaObjectUrl(url: string): Promise<string> {
  if (!url) return url
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return url
  const host = getAgentHostOrNull()
  if (!host?.capabilities.localMediaFetch) return resolveServerMediaUrl(url)
  const cached = objectUrlCache.get(url)
  if (cached) return cached
  const res = await hostFetch(url)
  if (!res.ok) throw new Error(`媒体加载失败（HTTP ${res.status}）`)
  const blob = await res.blob()
  const objectUrl = URL.createObjectURL(blob)
  objectUrlCache.set(url, objectUrl)
  return objectUrl
}
