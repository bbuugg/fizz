import type {
  MirrorBase,
  ReadmeRequest,
  ReadmeResponse,
  TreeRequest,
  TreeResponse
} from '../shared/types'
import { buildResponseMirror } from './mirrors'
import { groupRepoFiles, type RepoFile } from './group'
import {
  briefError,
  fetchWithRetry,
  parseNextLink,
  readErrorMessage
} from './http'
import { parseReadmeRequest, parseTreeRequest } from './validate'
import { encodeRepoPath } from '../shared/format'

const REPO_TIMEOUT_MS = 9_000
const MAX_TREE_PAGES = 6
const MAX_README_CHARS = 500_000
const TREE_CACHE_TTL = 3 * 60_000
const README_CACHE_TTL = 5 * 60_000

interface CacheEntry<T> {
  value: T
  expires: number
}

const treeCache = new Map<string, CacheEntry<TreeResponse>>()
const readmeCache = new Map<string, CacheEntry<ReadmeResponse>>()

function cacheGet<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key)
  if (!entry) return null
  if (Date.now() >= entry.expires) {
    map.delete(key)
    return null
  }
  return entry.value
}

function cacheSet<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttl: number) {
  if (map.size >= 80) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, { value, expires: Date.now() + ttl })
}

function hostLabel(base: MirrorBase): string {
  try {
    return new URL(base).host
  } catch {
    return base
  }
}

async function fetchHfTree(
  base: MirrorBase,
  repoId: string,
  signal?: AbortSignal
): Promise<RepoFile[]> {
  let url: string | undefined =
    `${base}/api/models/${encodeRepoPath(repoId)}/tree/main?recursive=true`
  const files: RepoFile[] = []
  let page = 0
  while (url && page < MAX_TREE_PAGES) {
    page++
    const res = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      REPO_TIMEOUT_MS,
      signal,
      2
    )
    if (!res.ok) throw new Error(await readErrorMessage(res))
    const data: unknown = await res.json()
    if (!Array.isArray(data)) {
      const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
      const message = typeof record.error === 'string' ? record.error : '仓库文件列表格式异常'
      throw new Error(message)
    }
    for (const item of data) {
      if (!item || typeof item !== 'object') continue
      const entry = item as {
        type?: unknown
        path?: unknown
        size?: unknown
        lfs?: { size?: unknown }
      }
      if (entry.type === 'directory' || entry.type === 'tree') continue
      if (typeof entry.path !== 'string' || !entry.path) continue
      const lfsSize = entry.lfs && typeof entry.lfs.size === 'number' ? entry.lfs.size : 0
      const size =
        typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size > 0
          ? entry.size
          : lfsSize
      files.push({ path: entry.path, size })
    }
    const nextHref = parseNextLink(res.headers.get('link'))
    if (!nextHref) {
      url = undefined
    } else {
      try {
        const parsed = new URL(nextHref)
        url = `${base}${parsed.pathname}${parsed.search}`
      } catch {
        url = undefined
      }
    }
  }
  return files
}

async function fetchModelScopeTree(
  repoId: string,
  signal?: AbortSignal
): Promise<RepoFile[]> {
  const url =
    `https://www.modelscope.cn/api/v1/models/${encodeRepoPath(repoId)}/repo/files` +
    '?Revision=master&Recursive=true'
  const res = await fetchWithRetry(
    url,
    { headers: { Accept: 'application/json' } },
    REPO_TIMEOUT_MS,
    signal,
    2
  )
  if (!res.ok) throw new Error(await readErrorMessage(res))
  const data: unknown = await res.json()
  const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  if (record.Code !== 200) {
    const message =
      typeof record.Message === 'string' && record.Message
        ? record.Message
        : `ModelScope 返回异常（Code ${String(record.Code ?? '?')}）`
    throw new Error(message)
  }
  const dataField = record.Data
  const dataRecord =
    dataField && typeof dataField === 'object' ? (dataField as Record<string, unknown>) : {}
  const rawFiles = Array.isArray(dataRecord.Files) ? dataRecord.Files : []
  const files: RepoFile[] = []
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') continue
    const entry = item as { Type?: unknown; Path?: unknown; Size?: unknown }
    if (entry.Type && entry.Type !== 'blob') continue
    if (typeof entry.Path !== 'string' || !entry.Path) continue
    const size =
      typeof entry.Size === 'number' && Number.isFinite(entry.Size) && entry.Size > 0
        ? entry.Size
        : 0
    files.push({ path: entry.Path, size })
  }
  return files
}

export async function getTree(payload: unknown, signal?: AbortSignal): Promise<TreeResponse> {
  const request: TreeRequest = parseTreeRequest(payload)
  const cacheKey = `${request.mirror}|${request.repoId}`
  if (!request.force) {
    const cached = cacheGet(treeCache, cacheKey)
    if (cached) return cached
  }
  const failures: string[] = []
  for (const base of buildResponseMirror(request.mirror)) {
    if (signal?.aborted) throw new Error('请求已取消')
    try {
      const files =
        base === 'https://modelscope.cn'
          ? await fetchModelScopeTree(request.repoId, signal)
          : await fetchHfTree(base, request.repoId, signal)
      if (files.length === 0) throw new Error('仓库为空或未找到可下载文件')
      const grouped = groupRepoFiles(files)
      const result: TreeResponse = {
        ok: true,
        repoId: request.repoId,
        mirror: base,
        requestedMirror: request.mirror,
        fallback: base !== request.mirror,
        groups: grouped.groups,
        allGroups: grouped.allGroups,
        fileCount: grouped.fileCount
      }
      cacheSet(treeCache, cacheKey, result, TREE_CACHE_TTL)
      return result
    } catch (err) {
      if (signal?.aborted) throw new Error('请求已取消')
      failures.push(`${hostLabel(base)}：${briefError(err)}`)
    }
  }
  throw new Error(`获取文件列表失败：${failures.join('；')}`)
}

function stripFrontMatter(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return normalized
  const end = normalized.indexOf('\n---\n', 4)
  if (end < 0) {
    if (normalized.endsWith('\n---')) return ''
    return normalized
  }
  return normalized.slice(end + 5).replace(/^\n+/, '')
}

function readmeUrl(base: MirrorBase, repoId: string): string {
  const repo = encodeRepoPath(repoId)
  if (base === 'https://modelscope.cn') {
    return `https://www.modelscope.cn/models/${repo}/resolve/master/README.md`
  }
  return `${base}/${repo}/raw/main/README.md`
}

export async function getReadme(
  payload: unknown,
  signal?: AbortSignal
): Promise<ReadmeResponse> {
  const request: ReadmeRequest = parseReadmeRequest(payload)
  const cacheKey = `${request.mirror}|${request.repoId}`
  if (!request.force) {
    const cached = cacheGet(readmeCache, cacheKey)
    if (cached) return cached
  }
  const failures: string[] = []
  let sawNotFound = false
  for (const base of buildResponseMirror(request.mirror)) {
    if (signal?.aborted) throw new Error('请求已取消')
    try {
      const res = await fetchWithRetry(
        readmeUrl(base, request.repoId),
        { headers: { Accept: 'text/plain, text/markdown, */*' } },
        REPO_TIMEOUT_MS,
        signal,
        2
      )
      if (!res.ok) {
        if (res.status === 404) sawNotFound = true
        throw new Error(await readErrorMessage(res))
      }
      const text = await res.text()
      if (!text.trim()) throw new Error('README 为空')
      let markdown = stripFrontMatter(text)
      if (markdown.length > MAX_README_CHARS) {
        markdown = `${markdown.slice(0, MAX_README_CHARS)}\n\n…（内容过长，已截断）`
      }
      const result: ReadmeResponse = {
        ok: true,
        repoId: request.repoId,
        mirror: base,
        markdown
      }
      cacheSet(readmeCache, cacheKey, result, README_CACHE_TTL)
      return result
    } catch (err) {
      if (signal?.aborted) throw new Error('请求已取消')
      failures.push(`${hostLabel(base)}：${briefError(err)}`)
    }
  }
  if (sawNotFound && failures.every((item) => item.includes('404'))) {
    throw new Error('该模型没有 README.md')
  }
  throw new Error(`获取 README 失败：${failures.join('；')}`)
}
