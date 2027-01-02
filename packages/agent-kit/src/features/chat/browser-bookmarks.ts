/**
 * 浏览器收藏夹：**全局一份**，通过服务端偏好（`fizz.web.browserBookmarks`）同步。
 *
 * 收藏进 `PREF_KEYS`（`writePref` 写本地缓存并上行 `POST /api/prefs`，下行经
 * `state-ws` 的 `prefs` 快照推给所有端），访问历史仍留在 `BrowserPane` 的
 * `sessionStorage` 里（会话内临时记录，不跨端）。
 */
import { useSyncExternalStore } from 'react'
import { MAX_BROWSER_BOOKMARKS, normalizeBookmarkUrl } from '@fizz/workspace/prefs'
import { readPref, subscribePrefs, writePref } from '../../shared/lib/prefs-sync'

const STORAGE_KEY = 'fizz.web.browserBookmarks'
const empty: readonly string[] = []
const listeners = new Set<() => void>()
let snapshot: readonly string[] = empty
let cached: string | null = null

function parse(raw: string | null): readonly string[] {
  try {
    const items: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(items)) return empty
    return items
      .filter((item): item is string => typeof item === 'string')
      .slice(0, MAX_BROWSER_BOOKMARKS)
  } catch {
    return empty
  }
}

/** 同步读当前收藏（供渲染与测试）；值没变时返回同一个引用，`useSyncExternalStore` 才稳定 */
export function readBookmarks(): readonly string[] {
  const raw = readPref(STORAGE_KEY)
  if (raw !== cached) {
    cached = raw
    snapshot = parse(raw)
  }
  return snapshot
}

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  const unsubscribe = subscribePrefs(STORAGE_KEY, listener)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    unsubscribe()
  }
}

export function useBrowserBookmarks(): readonly string[] {
  return useSyncExternalStore(subscribe, readBookmarks, () => empty)
}

function save(urls: readonly string[]): void {
  snapshot = urls
  writePref(STORAGE_KEY, JSON.stringify(urls))
  cached = readPref(STORAGE_KEY)
  notify()
}

/** 收藏 / 取消收藏当前网址（归一化后去重，最新的排最前，最多 60 条） */
export function toggleBookmark(value: string): void {
  const url = normalizeBookmarkUrl(value)
  if (!url) return
  const current = readBookmarks()
  save(
    current.includes(url)
      ? current.filter((item) => item !== url)
      : [url, ...current.filter((item) => item !== url)].slice(0, MAX_BROWSER_BOOKMARKS)
  )
}

/** 删除一条收藏（保留给后续「历史与收藏」面板的删除入口） */
export function removeBookmark(value: string): void {
  const url = normalizeBookmarkUrl(value)
  if (!url) return
  const current = readBookmarks()
  if (!current.includes(url)) return
  save(current.filter((item) => item !== url))
}
