/** Git 变更树只整理可见目录 / 文件行，滚动与测量交给通用虚拟列表。 */
import { useMemo, type ReactNode } from 'react'
import type { GitChange } from '@fizz/git'
import { changeListRows, type ChangeTreeDir, type TreePathItem } from '@fizz/agent-kit/shared/lib/git-change-tree'
import { VirtualList } from '@fizz/ui/virtual-list'
import { ChangeTreeRow } from '@fizz/agent-kit/features/git/GitChangeTree'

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
  const rows = useMemo(
    () => changeListRows(changes, treeView, collapsed),
    [changes, treeView, collapsed]
  )

  return (
    <VirtualList items={rows} getItemKey={row => row.key}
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
