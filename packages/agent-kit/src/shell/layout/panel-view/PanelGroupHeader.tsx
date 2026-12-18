"use client";

import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { useDrag } from 'react-dnd'
import { ChevronLeft, ChevronRight, GripVertical } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { PANEL_TAB_TYPE, useDndRef, type PanelTabDragItem } from '@fizz/agent-kit/shared/lib/dnd-context'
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

/** 同时观察滚动视口和内容，异步改名、加载字体、侧栏宽度变化都可能改变溢出。 */
function useTabScroll(activeKey: string | null) {
  const viewport = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false })
  useLayoutEffect(() => {
    const el = viewport.current
    const content = strip.current
    if (!el || !content) return
    // 判断能否收起箭头时加回它们的实际占位，避免箭头本身使标签条一直溢出。
    let overflow = false
    const measure = () => {
      const left = el.scrollLeft > 1
      const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 1
      const next = { overflow, left, right }
      setEdges((prev) => prev.overflow === next.overflow && prev.left === left && prev.right === right ? prev : next)
    }
    const resize = () => {
      const arrows = el.parentElement?.querySelectorAll<HTMLElement>('[data-tab-scroll]')
      let available = el.clientWidth
      arrows?.forEach((arrow) => { available += arrow.offsetWidth })
      overflow = content.offsetWidth > available + 1
      measure()
      const tab = Array.from(content.querySelectorAll<HTMLElement>('[data-tab-key]')).find(
        (node) => node.dataset.tabKey === activeKey
      )
      tab?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    observer.observe(content)
    el.addEventListener('scroll', measure, { passive: true })
    resize()
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [activeKey])
  const scroll = (direction: -1 | 1) => {
    const el = viewport.current
    if (el) el.scrollBy({ left: direction * Math.max(100, el.clientWidth * 0.8), behavior: 'smooth' })
  }
  return { viewport, strip, edges, scroll }
}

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
            {tabIds.map((key, index) => (
              <PanelTabMetaSlot key={key} tabKey={key}>
                {(meta) => (
                  <PanelTabItem
                    tabKey={key} groupId={id} groupTabIds={tabIds} index={index}
                    active={key === activeTabId} focused={focused} meta={meta} canCloseGroup={canCloseGroup}
                    onActivate={actions.activateAndSync} onClose={actions.closeAndSync}
                    onCloseGroup={actions.closeGroupAndSync} onRename={actions.renameTab} onReload={actions.reloadTab}
                  />
                )}
              </PanelTabMetaSlot>
            ))}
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
