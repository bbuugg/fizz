/** Git 变更树只整理可见目录 / 文件行，滚动与测量交给通用虚拟列表。 */
import { useMemo, type ReactNode } from 'react'
import type { GitChange } from '@fizz/workspace/git'
import { changeListRows, type ChangeTreeDir, type TreePathItem } from '@fizz/agent-kit/shared/lib/git-change-tree'
import { VirtualList } from '@fizz/ui/virtual-list'
import { ChangeTreeList, ChangeTreeRow } from '@fizz/agent-kit/features/git/GitChangeTree'

const DEFAULT_ROW_HEIGHT = 28
const OVERSCAN = 6

export function VirtualChangeList<T extends TreePathItem = GitChange>({
  changes,
  treeView,
  collapsed,
  onToggleDir,
  renderFile,
  renderDirActions,
  renderDirMenu,
  hideActions = false,
  estimatedHeight = DEFAULT_ROW_HEIGHT
}: {
  changes: T[]
  treeView: boolean
  collapsed: ReadonlySet<string>
  onToggleDir: (path: string) => void
  renderFile: (item: T, depth: number) => ReactNode
  renderDirActions?: (dir: ChangeTreeDir<T>) => ReactNode
  renderDirMenu?: (dir: ChangeTreeDir<T>) => ReactNode
  hideActions?: boolean
  estimatedHeight?: number
}) {
  // 一屏左右的树按目录整体过渡；长树仍只挂载可见行，使用虚拟列表的位移动画。
  const animateFolders = treeView && changes.length <= 32
  const rows = useMemo(
    () => animateFolders ? [] : changeListRows(changes, treeView, collapsed),
    [animateFolders, changes, treeView, collapsed]
  )

  if (animateFolders) return <ChangeTreeList changes={changes} collapsed={collapsed} onToggleDir={onToggleDir}
    renderFile={renderFile} hideActions={hideActions} renderDirActions={renderDirActions} renderDirMenu={renderDirMenu} />

  return (
    <VirtualList items={rows} getItemKey={row => row.key} animateReorder={treeView}
      scrollSelector="[data-git-scroll]" estimateSize={estimatedHeight} overscan={OVERSCAN}
      renderItem={row => <ChangeTreeRow
        row={row}
        collapsed={collapsed}
        onToggleDir={onToggleDir}
        renderFile={renderFile}
        hideActions={hideActions}
        renderDirActions={renderDirActions}
        renderDirMenu={renderDirMenu}
      />}
    />
  )
}
