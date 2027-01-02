/**
 * Git 面板 → 已打开 diff 标签的「刷新」通道。
 *
 * ## 为什么只剩这一条
 *
 * 文件标签外提后，打开 / 关闭 / 重命名 / 删除都走 `useAppContext()` 的
 * `openFileTabOf` / `closeFileTabOf` / `remapFileTabsOf` / `closeFilesOf`（内容状态真源在
 * `PanelSession.fileTabs`，见 `panel-session.ts`）。原先那些按 `panelKey` 认领的一次性
 * 命令通道（open / openDiff / remap / closeFiles …）与持续状态（activePath / activeLabel）
 * 都不再需要 —— 标签的挂出与寻址现在统一由 Provider 管。
 *
 * 只有「Git 轮询刷新已打开的 diff」这一条还跨组件：发方是独立渲染的 `GitPanel`，
 * 收方是散在各颗 diff 标签里的 `FileDocumentTab`，两者没有父子关系、也不该让 GitPanel
 * 反过来依赖内容组件。沿用 module store + useSyncExternalStore + nonce 的形态
 * （与旧的 `open-file.ts` 同构），按 `panelKey` 认领，分屏时两栏各认各的。
 */
import { useSyncExternalStore } from 'react'
import type { GitChange } from '@fizz/workspace/git'

interface Command<T> {
  panelKey: string
  payload: T
  nonce: number
}

let current: Command<readonly GitChange[] | null> | null = null
let seq = 0
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of listeners) l() }

/** Git 状态刷新后通知各 diff 标签重拉（payload 为 null = 全量重拉） */
export const refreshDiffsChannel = {
  request(panelKey: string, payload: readonly GitChange[] | null): void {
    if (!panelKey) return
    current = { panelKey, payload, nonce: ++seq }
    emit()
  },
  clear(nonce: number): void {
    if (current?.nonce === nonce) {
      current = null
      emit()
    }
  },
  use(panelKey: string | undefined): Command<readonly GitChange[] | null> | null {
    return useSyncExternalStore(
      (cb) => { listeners.add(cb); return () => { listeners.delete(cb) } },
      () => (panelKey && current?.panelKey === panelKey ? current : null),
      () => null
    )
  }
}
