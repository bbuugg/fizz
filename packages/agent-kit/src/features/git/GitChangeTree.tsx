/**
 * git 面板变更列表的树状**渲染**：目录行（可折叠、右侧操作位）+ 文件行回调。
 *
 * 建树逻辑在 `lib/git-change-tree.ts`（纯函数，可脱离 React 单独验证）；这里只管把节点画出来。
 *
 * 文件行与目录行的操作按钮都交给调用方渲染 —— 两组变更的按钮 / 状态码 / diff 都不同，
 * 塞在这里反而要往回调里塞一堆 props（见 `GitPanel` 的用法）。
 *
 * 泛型：工作区改动（`GitChange`）与历史提交的文件（`GitCommitFileStat`）共用同一套渲染，
 * 历史提交只是不给目录行操作 / 文件行按提交样式画。
 */
import { Fragment, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Folder } from 'lucide-react'
import type { GitChange } from '@fizz/git'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@fizz/ui/context-menu'
import { HoverRevealRow } from '@fizz/agent-kit/shared/components/HoverRevealRow'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  buildChangeTree,
  changeTreeIndent,
  type ChangeTreeDir,
  type ChangeTreeNode,
  type TreePathItem
} from '@fizz/agent-kit/shared/lib/git-change-tree'

/** 一棵渲染好的树（扁平输出，行序即屏幕上从上到下） */
function renderNodes<T extends TreePathItem>(
  nodes: ChangeTreeNode<T>[],
  collapsed: ReadonlySet<string>,
  onToggleDir: (path: string) => void,
  renderFile: (item: T, depth: number) => ReactNode,
  hideActions: boolean,
  renderDirActions?: (dir: ChangeTreeDir<T>) => ReactNode,
  renderDirMenu?: (dir: ChangeTreeDir<T>) => ReactNode
): ReactNode[] {
  return nodes.map((node) => {
    if (node.kind === 'file') {
      return <Fragment key={`f:${node.change.path}`}>{renderFile(node.change, node.depth)}</Fragment>
    }
    const isCollapsed = collapsed.has(node.path)
    const row = (
      <HoverRevealRow
        className="flex h-7 items-center gap-1.5 pr-2 text-sm text-foreground hover:bg-foreground/10"
        actions={hideActions ? undefined : renderDirActions?.(node)}
        /* 与文件行（`ChangeRow`）同一套：滚动时目录名不会从按钮底下穿出来 */
        actionsClassName="bg-gradient-to-l from-surface-1 from-70% to-transparent"
      >
        <button
          type="button"
          aria-expanded={!isCollapsed}
          onClick={() => onToggleDir(node.path)}
          title={node.path}
          style={changeTreeIndent(node.depth)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          {isCollapsed ? (
            <ChevronRight className="size-3.5 shrink-0" />
          ) : (
            <ChevronDown className="size-3.5 shrink-0" />
          )}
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
    return (
      <div key={`d:${node.path}`}>
        {/*
          目录行与文件行同一套骨架：整行一个 flex，左边是可截断的「折叠 + 名字」，右边是操作按钮。
          缩进放在左侧按钮上而不是整行上 —— 否则层级一深，右侧按钮也会跟着往右跑，不再固定。
          行尾浮层的定位 / 渐变底 / hover 显形都在 `HoverRevealRow`（与 `ChangeRow` 同一套）。

          长按 / 右键菜单只裹住**这一行**：子树是菜单的兄弟节点，右键孙子不会把爷爷的菜单
          一起打开（与 `GitHistory` / `FilesPanel` 同一条理由）。
        */}
        {renderDirMenu ? (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              {/* HoverRevealRow 没有转发 ref，用一层真实 DOM 承接合成事件 */}
              <div>{row}</div>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-56">{renderDirMenu(node)}</ContextMenuContent>
          </ContextMenu>
        ) : (
          row
        )}
        {/* 折叠时连子树一起不渲染：省掉几十个节点的 DOM，也免得里面的 diff 偷偷展开着 */}
        {!isCollapsed &&
          renderNodes(
            node.children,
            collapsed,
            onToggleDir,
            renderFile,
            hideActions,
            renderDirActions,
            renderDirMenu
          )}
      </div>
    )
  })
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
  return (
    <>
      {renderNodes(
        buildChangeTree(changes),
        collapsed,
        onToggleDir,
        renderFile,
        hideActions,
        renderDirActions,
        renderDirMenu
      )}
    </>
  )
}
