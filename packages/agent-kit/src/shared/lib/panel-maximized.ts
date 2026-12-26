/**
 * 右侧面板（SidePanel）的「最大化 / 全屏覆盖」状态：**按 scope 各记一份**。
 *
 * scope 与宽度同口径（`lib/panel-width.ts`）：主会话传会话 id，草稿传各自的存档地址。
 * 每个会话记住自己上次是不是全屏，切会话 / 收起再展开 / 刷新后重新打开面板都恢复。
 * 没存过 = 默认非全屏（挤压形态）。
 *
 * 只走本地存储 + 跨窗口 `storage` 事件（`prefs-sync`），不进 `PREF_KEYS`：
 * 这是设备形态相关的偏好，不需要跨端同步。
 * 键名 `fizz.web.panelMaximized.<scope>`（沿用 `fizz.web.*` 约定）。
 */
import { useSyncExternalStore } from 'react'
import {
  readPref,
  removePref,
  subscribePrefs,
  writePref
} from '@fizz/agent-kit/shared/lib/prefs-sync'

const KEY_PREFIX = 'fizz.web.panelMaximized.'

/** scope → 是否全屏。缓存住是为了让 `getPanelMaximized` 每次返回同一个值（useSyncExternalStore 要求） */
const cache = new Map<string, boolean>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** 读某个 scope 上次的全屏状态（没存过 = false） */
export function getPanelMaximized(scope: string): boolean {
  if (!cache.has(scope)) cache.set(scope, readPref(KEY_PREFIX + scope) === '1')
  return cache.get(scope) === true
}

/** 记下某个 scope 的全屏状态（只记 true；退出全屏时删键，回到默认） */
export function setPanelMaximized(scope: string, maximized: boolean): void {
  if (getPanelMaximized(scope) === maximized) return
  cache.set(scope, maximized)
  if (maximized) writePref(KEY_PREFIX + scope, '1')
  else removePref(KEY_PREFIX + scope)
  notify()
}

/**
 * 清掉已不在 `keep` 里的 scope 记录（会话被删掉时调用，与 `prunePanelWidths` 同一时机）。
 *
 * ⚠️ 同样**必须等会话列表真的加载完**再清：加载前 id 清单是空的，会把所有会话的记录一次性误删。
 */
export function prunePanelMaximized(keep: Iterable<string>): void {
  const kept = new Set(keep)
  let changed = false
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key === null || !key.startsWith(KEY_PREFIX)) continue
      const scope = key.slice(KEY_PREFIX.length)
      if (kept.has(scope)) continue
      removePref(key)
      cache.delete(scope)
      changed = true
    }
  } catch {
    // localStorage 不可用：本来也就只在内存缓存里，删不动就算了
    return
  }
  if (changed) notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// 别的窗口改了某个 scope 的键：缓存作废、重读（scope 不固定，订阅任意 key）
subscribePrefs('*', () => {
  cache.clear()
  notify()
})

/** 组件版：订阅某个 scope 的全屏状态（切 scope 就是换一份记录，各自独立） */
export function usePanelMaximized(scope: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => getPanelMaximized(scope),
    () => false
  )
}
