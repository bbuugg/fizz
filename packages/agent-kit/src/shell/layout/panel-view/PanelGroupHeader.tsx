"use client";

import { useContext, useLayoutEffect, useRef } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useDrag } from 'react-dnd'
import { ChevronLeft, ChevronRight, GripVertical } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { PANEL_TAB_TYPE, useDndRef, type PanelTabDragItem } from '@fizz/agent-kit/shared/lib/dnd-context'
import { useTabScroll } from '@fizz/agent-kit/shared/hooks/use-tab-scroll'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { PaneEdges } from '@fizz/agent-kit/shared/lib/pane-layout'
import type { PanelGroup } from '@fizz/agent-kit/shared/lib/panel-groups'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { autoLayoutTabs } from '@fizz/agent-kit/shared/lib/panel-store'
import { PanelLayoutMenu } from '@fizz/agent-kit/shared/components/PanelLayoutMenu'
import { HeaderLayoutContext } from '../WorkspaceLayout'
import { PanelTabMetaSlot } from './registry'
import { PanelActionsMenu } from './PanelActionsMenu'
import { PanelTabItem } from './PanelTabItem'
import type { GroupActions } from './types'

const BUTTON = 'app-no-drag size-[28px] shrink-0 text-muted-foreground'

export function PanelGroupHeader({ group, edges, actions, focused, canCloseGroup, canAutoLayout }: {
  group: PanelGroup
  edges: PaneEdges
  actions: GroupActions
  focused: boolean
  canCloseGroup: boolean
  /** 整块面板标签数大于 1 才显示自动布局入口（只有一个标签时布局无从谈起） */
  canAutoLayout: boolean
}) {
  const t = useT()
  const { id, tabIds, activeTabId } = group
  const { integrated, leftInset, rightInset, reportCrowded } = useContext(HeaderLayoutContext)
  const top = edges.touchesTop && integrated
  const left = edges.touchesTop && edges.touchesLeft ? leftInset : 0
  const right = edges.touchesTop && edges.touchesRight ? rightInset : 0
  const header = useRef<HTMLDivElement>(null)
  // 只判断角落能否容纳宿主按钮和最小标签区，不量坐标。降级后仍按原始宽度判断能否恢复。
  const reserved = left + right
  useLayoutEffect(() => {
    const el = header.current
    if (!el || !reserved) return
    const check = () => reportCrowded(id, el.clientWidth < reserved + 132)
    const observer = new ResizeObserver(check)
    observer.observe(el)
    check()
    return () => {
      observer.disconnect()
      reportCrowded(id, false)
    }
  }, [id, reserved, reportCrowded])

  const tabs = useTabScroll(activeTabId)
  const reduceMotion = useReducedMotion()
  const overflow = tabs.edges.overflow
  const [, drag] = useDrag<PanelTabDragItem, void>(() => ({
    type: PANEL_TAB_TYPE,
    item: { key: tabIds[0] ?? '', fromGroupId: id, groupId: id },
    canDrag: canCloseGroup && tabIds.length > 0
  }), [id, tabIds[0], canCloseGroup])
  const handle = useDndRef<HTMLDivElement>(drag)

  const arrow = (direction: -1 | 1) => {
    const back = direction === -1
    const title = back ? t('向左滚动标签') : t('向右滚动标签')
    return overflow && (
      <Button
        data-tab-scroll={direction}
        variant="ghost" size="icon" className={cn(BUTTON, 'hidden @min-[256px]/tabs:inline-flex')}
        aria-label={title} title={title} disabled={back ? !tabs.edges.left : !tabs.edges.right}
        onClick={() => tabs.scroll(direction)}
      >
        {back ? <ChevronLeft /> : <ChevronRight />}
      </Button>
    )
  }

  return (
    <div
      ref={header} data-group-header={id}
      className={cn('relative z-10 shrink-0', top ? 'app-drag h-[var(--app-titlebar-height)]' : 'h-[36px]')}
      style={top ? { paddingLeft: left, paddingRight: right } : undefined}
    >
      <div className="@container/tabs flex h-full min-w-0 items-center">
        {canCloseGroup && (
          <div
            ref={handle} data-group-handle={id} title={t('拖动整个组')}
            className="app-no-drag hidden h-full w-[24px] shrink-0 cursor-grab touch-none select-none items-center justify-center text-muted-foreground hover:text-foreground active:cursor-grabbing @min-[100px]/tabs:flex"
          >
            <GripVertical className="size-4" />
          </div>
        )}
        {arrow(-1)}
        <div ref={tabs.viewport} className="app-no-drag h-full min-w-0 max-w-full overflow-x-auto no-scrollbar">
          <div ref={tabs.strip} className="flex h-full w-max items-center">
            <AnimatePresence initial={false}>
              {tabIds.map((key, index) => (
                <motion.div
                  key={key}
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: 'auto', opacity: 1 }}
                  exit={{ width: 0, opacity: 0 }}
                  transition={reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.2, 0, 0, 1] }}
                  className="flex h-full shrink-0 items-center overflow-hidden"
                >
                  <PanelTabMetaSlot tabKey={key}>
                    {(meta) => (
                      <PanelTabItem
                        tabKey={key} groupId={id} groupTabIds={tabIds} index={index}
                        active={key === activeTabId} focused={focused} meta={meta} canCloseGroup={canCloseGroup}
                        onActivate={actions.activateAndSync} onClose={actions.closeAndSync}
                        onCloseGroup={actions.closeGroupAndSync} onRename={actions.renameTab} onReload={actions.reloadTab}
                      />
                    )}
                  </PanelTabMetaSlot>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
        {arrow(1)}
        {/*
          面板操作入口：标签条右端唯一一颗圆按钮，悬停 / 点击展开当前面板自己登记的菜单
          （`panel-actions.ts`）。没登记操作项的面板不渲染，标签区就把这点宽度让出来。
          外层留白包一层：`ml-auto` 推到最右，左右各留一点距离（无菜单项时 `empty:hidden`
          整块消失，不占位）。
        */}
        <div className="ml-auto flex shrink-0 items-center gap-0.5 px-1.5 empty:hidden">
          <PanelActionsMenu tabKey={activeTabId} className="app-no-drag" />
          {/* 自动布局只挂在整块面板的右上角（贴着顶边与右边的那个组），放在快捷操作入口右侧 */}
          {edges.touchesTop && edges.touchesRight && canAutoLayout && (
            <PanelLayoutMenu
              className="app-no-drag"
              onApply={(mode, orientation) => autoLayoutTabs(mode, orientation)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
