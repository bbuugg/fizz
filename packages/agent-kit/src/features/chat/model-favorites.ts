/** 收藏是本机偏好。只保存身份，名称、可用范围与实际选项始终读当前模型清单。 */
import { useSyncExternalStore } from 'react'

const storageKey = 'fizz.web.modelFavorites'
const listeners = new Set<() => void>()
const empty = new Set<string>()
let snapshot: ReadonlySet<string> | undefined

export function favoriteKey(backend: 'builtin' | 'acp', configId: string, modelId?: string): string {
  return JSON.stringify([backend, configId, modelId ?? null])
}

export function filterModelSections<Row extends { key: string; search: string }>(
  sections: { key: string; name: string; rows: Row[] }[], keyword: string, favorites?: ReadonlySet<string>,
) {
  if (!keyword && !favorites) return sections
  return sections.map((section) => ({
    ...section,
    rows: section.rows.filter((row) => (!favorites || favorites.has(row.key)) && row.search.includes(keyword)),
  })).filter((section) => section.rows.length > 0)
}

export function readFavorites(): ReadonlySet<string> {
  if (!snapshot) {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
      snapshot = Array.isArray(ids) ? new Set(ids.filter((id) => typeof id === 'string')) : empty
    } catch {
      snapshot = empty
    }
  }
  return snapshot
}

function notify() {
  for (const listener of listeners) listener()
}

function onStorage(event: StorageEvent) {
  if (event.key !== storageKey && event.key !== null) return
  snapshot = undefined
  notify()
}

function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) window.removeEventListener('storage', onStorage)
  }
}

export function useModelFavorites() {
  return useSyncExternalStore(subscribe, readFavorites, () => empty)
}

export function toggleModelFavorite(key: string) {
  const next = new Set(readFavorites())
  if (next.has(key)) next.delete(key)
  else next.add(key)
  snapshot = next
  try {
    localStorage.setItem(storageKey, JSON.stringify([...next]))
  } catch {
    // 禁用存储时仍可在本次会话内使用。
  }
  notify()
}
