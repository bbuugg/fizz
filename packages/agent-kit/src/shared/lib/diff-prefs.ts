/**
 * diff 视图偏好：统一视图的行号是**单列**还是**双列**。
 *
 * 双列（旧行号 + 新行号）是 GitHub 的口径；单列只留「这一行在结果文件里的位置」，
 * 删除行退回旧行号 —— 窄面板里省一列宽度，读改动也少一列干扰。
 *
 * 全局一份（不按工作区 / 文件）：和折行一样是「看代码的手感」，换项目时还回默认才叫别扭。
 * 默认单列；存 `'0'` 才是双列。
 *
 * 与 `editor-view-prefs.ts` 同一套 `useSyncExternalStore` 写法；跨窗口 / 服务端下行
 * 一律走 `prefs-sync` 的 `subscribePrefs`，不要自己挂 `storage` 监听。
 */
import { useSyncExternalStore } from 'react'
import { readPref, subscribePrefs, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'

const SINGLE_GUTTER_KEY = 'fizz.web.diffSingleGutter'

const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** 是否只显示一列行号；存了 `'0'` 才切回双列 */
export function getDiffSingleGutter(): boolean {
  return readPref(SINGLE_GUTTER_KEY) !== '0'
}

export function setDiffSingleGutter(value: boolean): void {
  // 写盘即广播（本窗口）并同步到别的窗口 / 端（见 prefs-sync）
  writePref(SINGLE_GUTTER_KEY, value ? '1' : '0')
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// 模块级一份：别的窗口改了偏好、或服务端下行，重读后唤醒所有订阅者。
// `subscribePrefs` 在 SSR 上是空操作，所以不必再判断 window。
subscribePrefs(SINGLE_GUTTER_KEY, notify)

// 服务端快照 = 默认值，与客户端首帧一致，不会 hydration 打架
export function useDiffSingleGutter(): boolean {
  return useSyncExternalStore(subscribe, getDiffSingleGutter, () => true)
}
