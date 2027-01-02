/**
 * 语音相关偏好的读写（`PREF_KEYS` 里那几个 `voice*` / `speech*`）。
 *
 * 全部走 `prefs-sync` 的 `readPref` / `writePref` / `subscribePrefs`：
 * 这些值要么跨端一致（服务端跑模型，选中的模型必须跟着服务端走），要么至少跨窗口
 * （桌面的设置窗口与主窗口是两个渲染进程）。
 *
 * 这里只提供**极薄的一层**：`usePreference(key, fallback)` + `setPreference(key, value)`。
 * 不逐个包成 `useVoiceBackend` 之类的具名 hook —— 五个值各写一遍读写 + 订阅 + SSR 兜底，
 * 收益只是调用点短两个字符，代价是新增一个偏好就要再抄一遍。
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { PrefKey } from '@fizz/workspace/prefs'
import { readPref, subscribePrefs, writePref } from './prefs-sync'

/** key → 订阅者（`useSyncExternalStore` 的 subscribe 必须是稳定引用，所以按 key 缓存） */
const listeners = new Map<string, Set<() => void>>()
const subscribed = new Set<string>()

function notify(key: string): void {
  const set = listeners.get(key)
  if (!set) return
  for (const listener of set) listener()
}

/** 第一次用到某个 key 时挂上全局偏好总线（模块级单例，不需要退订） */
function ensureSubscribed(key: string): void {
  if (subscribed.has(key)) return
  subscribed.add(key)
  subscribePrefs(key, () => notify(key))
}

function subscribe(key: string, listener: () => void): () => void {
  ensureSubscribed(key)
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(listener)
  return () => {
    listeners.get(key)?.delete(listener)
  }
}

/** 读一个偏好（没存过 = 给定兜底值） */
export function getPreference(key: PrefKey, fallback: string): string {
  return readPref(key) ?? fallback
}

/** 写一个偏好（跨端同步由 `prefs-sync` 负责） */
export function setPreference(key: PrefKey, value: string): void {
  writePref(key, value)
  notify(key)
}

/** 订阅一个偏好 */
export function usePreference(key: PrefKey, fallback: string): string {
  const subscribeStable = useMemo(() => (listener: () => void) => subscribe(key, listener), [key])
  return useSyncExternalStore(
    subscribeStable,
    () => getPreference(key, fallback),
    () => fallback
  )
}
