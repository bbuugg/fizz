/**
 * 「打开文件后定位到某一行」的一次性命令通道。
 *
 * 发方是文件面板的正文搜索结果（`FilesPanel`），收方是散在各颗文件标签里的
 * `FileDocumentTab`，两者没有父子关系；走 props 需要穿过 `openFileTabOf` / `FilePanelTab`
 * 与手机端的另一份 provider，改动面太大。这里沿用 `file-preview-bridge.ts` 的
 * module store + `useSyncExternalStore` + nonce 形态。
 *
 * 按 **tabKey** 认领（不是 panelKey）：一颗标签只有一个接收方，而 `openFileTabOf`
 * 本来就同步返回 tabKey，发方拿得到。
 *
 * 非活动标签在 SidePanel 里是 `display:none`，此时 reveal 的滚动位置会算错；所以
 * `FileDocumentTab` 只在「可见 + 内容已加载」时才把它交给 Monaco。
 */
import { useSyncExternalStore } from 'react'

/** 发方只需给行号与查询词；nonce 由通道生成 */
export interface FileRevealRequest {
  line: number
  query: string
}

/** 交给 Monaco 的一次定位指令（`nonce` 变化 = 新的一次点击） */
export interface FileRevealTarget extends FileRevealRequest {
  nonce: number
}

export interface FileRevealCommand {
  tabKey: string
  payload: FileRevealRequest
  nonce: number
}

let current: FileRevealCommand | null = null
let seq = 0
const listeners = new Set<() => void>()
const emit = (): void => {
  for (const listener of listeners) listener()
}

export const fileRevealChannel = {
  request(tabKey: string, payload: FileRevealRequest): void {
    if (!tabKey) return
    current = { tabKey, payload, nonce: ++seq }
    emit()
  },
  clear(nonce: number): void {
    if (current?.nonce === nonce) {
      current = null
      emit()
    }
  },
  use(tabKey: string | undefined): FileRevealCommand | null {
    return useSyncExternalStore(
      (cb) => {
        listeners.add(cb)
        return () => {
          listeners.delete(cb)
        }
      },
      () => (tabKey && current?.tabKey === tabKey ? current : null),
      () => null
    )
  }
}
