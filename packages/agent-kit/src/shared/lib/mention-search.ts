/** `@` 搜索只在 Composer 防抖一次。这里合并同词请求，短暂保留可用命中供退格复用。 */
import type { FsSearchResult } from '@fizz/contracts/agent-api'

/** 搜索中（undefined）和失败重试（null）仍接管按键，成功返回空列表时收起。 */
export function shouldShowMentionList(query: string | null, result: FsSearchResult | null | undefined): boolean {
  return query !== null && result?.entries.length !== 0
}

/** 等待下一次结果时只保留已有命中供展示，按键选择仍只使用当前查询的结果。 */
export function mentionPanelResult(
  current: FsSearchResult | null | undefined,
  previous: FsSearchResult | null | undefined
) {
  if (current === null) return null
  const result = current ?? previous
  return result?.entries.length ? result : undefined
}

interface MentionSearchOptions {
  search: (query: string) => Promise<FsSearchResult>
  cacheLimit?: number
  cacheTtlMs?: number
  now?: () => number
}

interface CachedResult {
  result: FsSearchResult
  at: number
}

export function createMentionSearcher(options: MentionSearchOptions) {
  const limit = Math.max(0, options.cacheLimit ?? 40)
  const ttl = Math.max(0, options.cacheTtlMs ?? 1500)
  const now = options.now ?? Date.now
  const cache = new Map<string, CachedResult>()
  const inflight = new Map<string, Promise<FsSearchResult>>()

  function search(query: string): Promise<FsSearchResult> {
    // 纯文件名模糊搜索不区分大小写；路径直查需要保留 POSIX 路径大小写。
    const raw = query.trim()
    const key = /[\\/]/.test(raw) ? raw : raw.toLowerCase()
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      if (now() - cached.at < ttl) {
        cache.set(key, cached)
        return Promise.resolve(cached.result)
      }
    }
    const running = inflight.get(key)
    if (running) return running
    const task = options.search(query).then((result) => {
      // reset 前发出的请求不能覆盖新工作区；空结果或不完整的清单不能阻碍重试。
      if (inflight.get(key) === task && limit && result.entries.length && !result.truncated && !result.indexTruncated) {
        cache.set(key, { result, at: now() })
        const oldest = cache.keys().next()
        if (cache.size > limit && !oldest.done) cache.delete(oldest.value)
      }
      return result
    }).finally(() => {
      if (inflight.get(key) === task) inflight.delete(key)
    })
    inflight.set(key, task)
    return task
  }

  return {
    search,
    reset() {
      cache.clear()
      inflight.clear()
    }
  }
}
