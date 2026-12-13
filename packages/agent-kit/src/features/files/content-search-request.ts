/**
 * 「在文件面板里打开正文搜索」的全局请求（Ctrl / ⌘ + Shift + F）。
 *
 * 快捷键的监听在 `app-shell`（window 捕获阶段），真正要打开搜索框的是**某一个**对话标签
 * 里的 `FilesPanel` —— 两者隔着标签装配，不是一棵能传回调的子树。而「先 showSideTab 把
 * 面板挂出来、再派发 window 事件」这条路走不通：事件在 FilesPanel 的监听挂上之前就发完了，
 * 请求直接丢（面板本来就在时又恰好能用，属于最难查的「有时灵」）。所以与
 * `open-file.ts` 同一套做法：**先存后取**，面板挂载时 / 挂载后读走。
 *
 * ## 为什么带 panelKey
 *
 * 分屏 / 后台标签里可能同时挂着**多套**文件面板（同一个工作区的都有）。只按「有没有文件
 * 面板」认领，请求会被最先跑 effect 的那套消费掉 —— 搜索框开在别的标签里，用户看着自己
 * 这一栏毫无反应。带上发起方标签的 key，只有目标面板能消费。
 */
import { useSyncExternalStore } from 'react'

export interface FilesContentSearchRequest {
  /** 目标面板所属对话标签的 key（`ConversationTab` 传给 `FilesPanel` 的 `panelKey`） */
  panelKey: string
  /** 自增序号：值相同 = 同一条请求（连按两次也能再触发一次） */
  nonce: number
}

let current: FilesContentSearchRequest | null = null
let seq = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** 请求在（某个标签的）文件面板里打开正文搜索。面板还没挂出来也没关系，请求会留着 */
export function requestFilesContentSearch(panelKey: string): void {
  if (!panelKey) return
  current = { panelKey, nonce: ++seq }
  emit()
}

/**
 * 消费掉一条请求（面板处理完立刻调用，否则每次重渲染都会把搜索框重新打开一遍）。
 * 按 `nonce` 核对：期间又来了新请求时不能误清掉新的那条。
 */
export function consumeFilesContentSearch(nonce: number): void {
  if (current?.nonce !== nonce) return
  current = null
  emit()
}

/** 订阅当前待处理的请求（没有则 null）。必须在 React 组件里用 */
export function useFilesContentSearchRequest(): FilesContentSearchRequest | null {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    () => current,
    () => null
  )
}
