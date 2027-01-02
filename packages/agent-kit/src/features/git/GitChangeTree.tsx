/**
 * git 面板变更列表的树状**渲染**：目录行（可折叠、右侧操作位）+ 文件行回调。
 *
 * 建树与摊平逻辑在 `lib/git-change-tree.ts`（纯函数，可脱离 React 单独验证）；这里只管
 * 把行画出来。`VirtualChangeList` 与 `ChangeTreeList` 共用同一份行渲染器，避免树状 /
 * 虚拟化两套长得不一样。
 *
 * 泛型：工作区改动（`GitChange`）与历史提交的文件（`GitCommitFileStat`）共用同一套渲染，
 * 历史提交只是不给目录行操作 / 文件行按提交样式画。
 */
import { Fragment, type ReactNode } from 'react'
import { Folder } from 'lucide-react'
import { GitChevron, GitDisclosure } from './GitDisclosure'
import type { GitChange } from '@fizz/workspace/git'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@fizz/ui/context-menu'
import { HoverRevealRow } from '@fizz/agent-kit/shared/components/HoverRevealRow'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  buildChangeTree,
  type ChangeTreeNode,
  changeTreeIndent,
  type ChangeListRow,
  type ChangeTreeDir,
  type TreePathItem
} from '@fizz/agent-kit/shared/lib/git-change-tree'

/** 目录行：整行可折叠 / 展开，右侧操作位与长按菜单交给调用方 */
export function ChangeTreeDirRow<T extends TreePathItem>({
  node,
  collapsed,
  onToggleDir,
  hideActions,
  renderDirActions,
  renderDirMenu
}: {
  node: ChangeTreeDir<T>
  collapsed: boolean
  onToggleDir: (path: string) => void
  hideActions: boolean
  renderDirActions?: (dir: ChangeTreeDir<T>) => ReactNode
  renderDirMenu?: (dir: ChangeTreeDir<T>) => ReactNode
}) {
  const row = (
    <HoverRevealRow
      className="flex h-7 items-center gap-1.5 pr-2 text-sm text-foreground hover:bg-foreground/10"
      actions={hideActions ? undefined : renderDirActions?.(node)}
      /* 与文件行（`ChangeRow`）同一套：滚动时目录名不会从按钮底下穿出来 */
      actionsClassName="bg-gradient-to-l from-surface-1 from-70% to-transparent"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => onToggleDir(node.path)}
        title={node.path}
        style={changeTreeIndent(node.depth)}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
      >
        <GitChevron open={!collapsed} />
        <Folder className="size-4 shrink-0 text-primary/80" />
        {/* 平时目录名吃满整行；hover 整行时才让出浮层那一段（两颗按钮）；手机上不渲染浮层 */}
        <span
          data-name-text
          className={cn(
            'min-w-0 flex-1 truncate transition-[padding]',
            !hideActions && 'group-hover/row:pe-18 [@media(hover:none)]:pe-18'
          )}
        >
          {node.name}
        </span>
      </button>
    </HoverRevealRow>
  )
  return renderDirMenu ? (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {/* HoverRevealRow 没有转发 ref，用一层真实 DOM 承接合成事件 */}
        <div>{row}</div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">{renderDirMenu(node)}</ContextMenuContent>
    </ContextMenu>
  ) : (
    row
  )
}

/** 列表里的一行（目录或文件），供虚拟 / 非虚拟两种列表共用 */
export function ChangeTreeRow<T extends TreePathItem>({
  row,
  collapsed,
  onToggleDir,
  renderFile,
  hideActions,
  renderDirActions,
  renderDirMenu
}: {
  row: ChangeListRow<T>
  collapsed: ReadonlySet<string>
  onToggleDir: (path: string) => void
  renderFile: (item: T, depth: number) => ReactNode
  hideActions: boolean
  renderDirActions?: (dir: ChangeTreeDir<T>) => ReactNode
  renderDirMenu?: (dir: ChangeTreeDir<T>) => ReactNode
}) {
  if (row.kind === 'file') {
    return <>{renderFile(row.change, row.depth)}</>
  }
  return (
    <ChangeTreeDirRow
      node={row.dir}
      collapsed={collapsed.has(row.dir.path)}
      onToggleDir={onToggleDir}
      hideActions={hideActions}
      renderDirActions={renderDirActions}
      renderDirMenu={renderDirMenu}
    />
  )
}

/**
 * 渲染一整组变更（树状）。两个分组各自传自己的 `changes` / `collapsed`，互不干扰。
 */
export function ChangeTreeList<T extends TreePathItem = GitChange>({
  changes,
  collapsed,
  onToggleDir,
  renderFile,
  renderDirActions,
  renderDirMenu,
  hideActions = false
}: {
  changes: T[]
  /** 折叠中的目录路径（调用方持有，这样刷新状态后展开态还在） */
  collapsed: ReadonlySet<string>
  onToggleDir: (path: string) => void
  /** 文件行：由调用方渲染（`depth` 是层级，用来缩进） */
  renderFile: (item: T, depth: number) => ReactNode
  /**
   * 目录行右侧的操作按钮：由调用方渲染（暂存 / 回滚整棵子树 —— 按钮长得跟文件行一样，
   * 但语义与状态都在 `GitPanel` 里，塞进来这里只会多一层 props 传递）。
   * 不给就只渲染成原来的折叠加计数。
   */
  renderDirActions?: (dir: ChangeTreeDir<T>) => ReactNode
  /**
   * 目录行的长按 / 右键菜单项：由调用方渲染（与 `renderDirActions` 同一批操作）。
   * 不给就不裹 ContextMenu。
   */
  renderDirMenu?: (dir: ChangeTreeDir<T>) => ReactNode
  /** 手机上隐藏行尾操作浮层（改走 `renderDirMenu`），与文件行的 `ChangeRow` 同一判据 */
  hideActions?: boolean
}) {
  function renderNode(node: ChangeTreeNode<T>): ReactNode {
    if (node.kind === 'file') return <Fragment key={node.change.path}>{renderFile(node.change, node.depth)}</Fragment>
    const open = !collapsed.has(node.path)
    return <Fragment key={node.path}>
      <ChangeTreeDirRow node={node} collapsed={!open} onToggleDir={onToggleDir}
        hideActions={hideActions} renderDirActions={renderDirActions} renderDirMenu={renderDirMenu} />
      <GitDisclosure open={open}>{open && node.children.map(renderNode)}</GitDisclosure>
    </Fragment>
  }
  return <>{buildChangeTree(changes).map(renderNode)}</>
}
