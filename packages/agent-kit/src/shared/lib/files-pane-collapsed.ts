/**
 * 文件面板左侧「文件列表面板」（文件树）的收起状态。
 *
 * 首次打开默认展开，之后记住用户上次的选择。
 * 收起 / 展开是用户的浏览习惯，全局一份（与 `files-pane-width.ts` 同口径），
 * 只走本地存储 + 跨窗口 `storage` 事件（`prefs-sync`），不进 `PREF_KEYS`。
 *
 * 只有显式存过 `'1'` 才收起。
 */
import { useSyncExternalStore } from 'react'
import { readPref, subscribePrefs, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'

const KEY = 'fizz.web.filesPaneCollapsed'

const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** 文件列表面板是否收起；没存过 = 展开 */
export function getFilesPaneCollapsed(): boolean {
  return readPref(KEY) === '1'
}

export function setFilesPaneCollapsed(value: boolean): void {
  writePref(KEY, value ? '1' : '0')
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

subscribePrefs(KEY, notify)

// 服务端快照 = 默认值，与客户端首帧一致
export function useFilesPaneCollapsed(): boolean {
  return useSyncExternalStore(subscribe, getFilesPaneCollapsed, () => false)
}
