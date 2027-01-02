/**
 * 在线插件目录：从 `fizz-plugins` GitHub 组织发现公开插件，复用 `PluginCatalogItem`
 * 与 `source: 'git'` 安装链路。服务端统一缓存，客户端刷新失败时保留旧列表不清除。
 */
import type { PluginCatalogItem } from '@fizz/plugin'
import { discoverServerPlugins } from './plugin-roots'
import { isNewerPluginVersion } from './plugin-catalog'

const ORG = 'fizz-plugins'
const REPOS_API = `https://api.github.com/orgs/${ORG}/repos?per_page=100&type=public`
const RAW_BASE = `https://raw.githubusercontent.com/${ORG}`
const CACHE_TTL_MS = 15 * 60 * 1000
const FETCH_TIMEOUT_MS = 8000
const CONCURRENCY = 6
const REPO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,100}$/
const ICON_MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
}

interface OrgRepo {
  name: string
  default_branch?: string
  archived?: boolean
  fork?: boolean
}

interface Manifest {
  id?: string
  name?: string
  description?: string
  version?: string
  tags?: string[]
  icon?: string
  i18n?: PluginCatalogItem['i18n']
}

// 远端目录可缓存；本机安装状态每次响应时重新合并。
type OnlinePluginMetadata = Omit<PluginCatalogItem, 'installed' | 'installedVersion' | 'updateAvailable'>

interface CatalogOptions {
  refresh?: boolean
  /** 延迟解析凭据：缓存命中时不应探测本机 CLI。 */
  githubToken?: string | (() => Promise<string | undefined>)
}

class CatalogHttpError extends Error {
  constructor(readonly status: number, url: string) {
    super(`HTTP ${status}: ${url}`)
  }
}

let cache: { items: OnlinePluginMetadata[]; fetchedAt: number } | null = null
let inflight: Promise<OnlinePluginMetadata[]> | null = null

async function fetchBytes(url: string, maxBytes = 256 * 1024, githubToken?: string): Promise<Buffer> {
  // 只给 api.github.com 带凭证：在线目录列表按认证用户算 5000 次/小时，
  // 避免匿名 60 次/小时/IP 的共享出口限流；raw.githubusercontent.com 不需要 token。
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' }
  if (githubToken && url.startsWith('https://api.github.com/')) {
    headers.Authorization = `Bearer ${githubToken}`
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers
  })
  if (!response.ok) throw new CatalogHttpError(response.status, url)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) throw new Error(`响应过大：${url}`)
  return bytes
}

async function fetchText(url: string, maxBytes = 256 * 1024, githubToken?: string): Promise<string> {
  return (await fetchBytes(url, maxBytes, githubToken)).toString('utf8')
}

async function mapWithLimit<T, R>(items: T[], limit: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      results[index] = await map(items[index])
    }
  }))
  return results
}

async function loadIcon(repo: string, branch: string, icon: string | undefined): Promise<string | undefined> {
  // 远端清单的 icon 必须是插件根目录内的相对文件名，不接受 data URI 或外部 URL
  if (!icon || !/^[A-Za-z0-9._-]{1,80}$/.test(icon)) return undefined
  const dot = icon.lastIndexOf('.')
  const mime = dot < 0 ? undefined : ICON_MIME[icon.slice(dot).toLowerCase()]
  if (!mime) return undefined
  try {
    const url = `${RAW_BASE}/${repo}/${encodeURIComponent(branch)}/${icon}`
    const bytes = await fetchBytes(url, 48 * 1024)
    const uri = mime === 'image/svg+xml'
      ? `data:image/svg+xml,${encodeURIComponent(bytes.toString('utf8'))}`
      : `data:${mime};base64,${bytes.toString('base64')}`
    return uri.length <= 64_000 ? uri : undefined
  } catch {
    return undefined
  }
}

async function loadRepoItem(repo: OrgRepo): Promise<OnlinePluginMetadata | null> {
  if (!REPO_NAME_RE.test(repo.name) || repo.archived || repo.fork) return null
  const branch = repo.default_branch ?? 'main'
  if (!BRANCH_RE.test(branch)) return null
  let text: string
  try {
    text = await fetchText(`${RAW_BASE}/${repo.name}/${encodeURIComponent(branch)}/plugin.json`)
  } catch (error) {
    // 只有明确没有清单的仓库才跳过；超时 / 5xx 不能把一次失败固化成部分目录。
    if (error instanceof CatalogHttpError && error.status === 404) return null
    throw error
  }
  let manifest: Manifest
  try {
    manifest = JSON.parse(text) as Manifest
  } catch {
    return null
  }
  // 清单 id 必须与仓库名一致，否则「点安装」会装错仓库
  if (manifest.id !== repo.name || !manifest.name) return null
  const icon = await loadIcon(repo.name, branch, manifest.icon)
  return {
    id: manifest.id,
    name: manifest.name,
    ...(manifest.description ? { description: manifest.description } : {}),
    ...(manifest.version ? { version: manifest.version } : {}),
    ...(manifest.tags ? { tags: manifest.tags } : {}),
    ...(manifest.i18n ? { i18n: manifest.i18n } : {}),
    ...(icon ? { icon } : {})
  }
}

async function fetchOnlineCatalog(githubToken?: string): Promise<OnlinePluginMetadata[]> {
  const repos = JSON.parse(await fetchText(REPOS_API, 256 * 1024, githubToken)) as OrgRepo[]
  if (!Array.isArray(repos)) throw new Error('组织仓库列表格式不正确')
  const items = await mapWithLimit(repos, CONCURRENCY, loadRepoItem)
  return items.filter((item): item is OnlinePluginMetadata => item !== null)
    .sort((a, b) => a.id.localeCompare(b.id))
}

/** `refresh` 强制重新拉取；普通请求在缓存有效期内直接复用，失败时回退到上次成功的缓存。 */
async function loadOnlinePluginMetadata(opts: CatalogOptions): Promise<OnlinePluginMetadata[]> {
  if (!opts.refresh && cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache.items
  if (inflight) return inflight
  inflight = Promise.resolve().then(async () => {
    const token = typeof opts.githubToken === 'function' ? await opts.githubToken() : opts.githubToken
    return fetchOnlineCatalog(token)
  }).then(items => {
    cache = { items, fetchedAt: Date.now() }
    return items
  }).finally(() => { inflight = null })
  try {
    return await inflight
  } catch (err) {
    if (!opts.refresh && cache) return cache.items
    throw err
  }
}

/** GitHub 连接状态变化后清掉缓存，让认证额度（或匿名回落）立即生效 */
export function clearOnlinePluginCatalogCache(): void {
  cache = null
  inflight = null
}

/** 安装 / 更新 / 卸载后即使远端目录命中缓存，本地标记也立即更新。 */
export async function listOnlinePluginCatalog(opts: CatalogOptions = {}): Promise<PluginCatalogItem[]> {
  const items = await loadOnlinePluginMetadata(opts)
  const installed = new Map((await discoverServerPlugins()).map(item => [item.id, item.manifest?.version]))
  return items.map(item => {
    const installedVersion = installed.get(item.id)
    return {
      ...item,
      installed: installed.has(item.id),
      ...(installedVersion ? { installedVersion } : {}),
      updateAvailable: isNewerPluginVersion(item.version, installedVersion)
    }
  })
}
