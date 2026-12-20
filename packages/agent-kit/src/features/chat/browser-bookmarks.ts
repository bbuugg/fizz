/**
 * 浏览器收藏夹：**全局一份**，通过服务端偏好（`fizz.web.browserBookmarks`）同步。
 *
 * 之前收藏和访问历史一起存在 `sessionStorage['browser:stars:<会话 id>']`，于是：
 * 1. 跟着会话走 —— 换个会话 / 新开标签就看不到收藏；
 * 2. `sessionStorage` 是单个浏览器标签的生命周期 —— 关掉窗口就没了，多标签之间也不共享；
 * 3. 各端（web / 桌面 / 手机）各存各的，服务端没有这份数据。
 *
 * 现在收藏进 `PREF_KEYS`（`writePref` 写本地缓存并上行 `POST /api/prefs`，下行经
 * `state-ws` 的 `prefs` 快照推给所有端），访问历史仍留在 `BrowserPane` 的
 * `sessionStorage` 里（会话内临时记录，不跨端）。
 */
import { useSyncExternalStore } from 'react'
import { MAX_BROWSER_BOOKMARKS, normalizeBookmarkUrl } from '@fizz/contracts'
import { readPref, subscribePrefs, writePref } from '../../shared/lib/prefs-sync'

const STORAGE_KEY = 'fizz.web.browserBookmarks'
/** 老版本按会话存在 sessionStorage 里的收藏 key 前缀（迁移用） */
const LEGACY_PREFIX = 'browser:stars:'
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

/**
 * 把老版本留在当前标签 `sessionStorage` 里的按会话收藏并入全局收藏（一次性）。
 *
 * 只扫当前标签能看到的那些 key，合并完即删掉旧 key，避免取消收藏后被旧数据复活。
 * `sessionStorage` 不可用（SSR / 隐私模式）时静默跳过。
 */
export function migrateLegacyBookmarks(): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    const keys: string[] = []
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(LEGACY_PREFIX)) keys.push(key)
    }
    if (!keys.length) return
    const merged = [...readBookmarks()]
    for (const key of keys) {
      try {
        const items: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]')
        if (Array.isArray(items)) {
          for (const item of items) {
            if (typeof item !== 'string') continue
            const url = normalizeBookmarkUrl(item)
            if (url && !merged.includes(url)) merged.push(url)
          }
        }
      } catch {
        // 旧数据坏了就跳过，别拖累其它会话的收藏
      }
      sessionStorage.removeItem(key)
    }
    if (merged.length) save(merged.slice(0, MAX_BROWSER_BOOKMARKS))
  } catch {
    // 存储被禁用：本次会话仍可用内存态
  }
}

migrateLegacyBookmarks()
