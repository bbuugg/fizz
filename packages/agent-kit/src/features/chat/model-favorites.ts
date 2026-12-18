/** 收藏通过服务端偏好同步。只保存身份，实际选项始终读当前模型清单。 */
import { useSyncExternalStore } from 'react'
import { readPref, subscribePrefs, writePref } from '../../shared/lib/prefs-sync'

const storageKey = 'fizz.web.modelFavorites'
const listeners = new Set<() => void>()
const empty = new Set<string>()
let snapshot: ReadonlySet<string> = empty
let cached: string | null = null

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
  const raw = readPref(storageKey)
  if (raw !== cached) {
    cached = raw
    try {
      const ids: unknown = JSON.parse(raw ?? '[]')
      snapshot = Array.isArray(ids) ? new Set(ids.filter((id) => typeof id === 'string')) : empty
    } catch {
      snapshot = empty
    }
  }
  return snapshot
}

function subscribe(listener: () => void) {
  const unsubscribe = subscribePrefs(storageKey, listener)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    unsubscribe()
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
  writePref(storageKey, JSON.stringify([...next]))
  cached = readPref(storageKey)
  for (const listener of listeners) listener()
}
