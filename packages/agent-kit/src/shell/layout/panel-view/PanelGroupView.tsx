"use client";

import { useEffect, useRef, useState } from 'react'
import { useDrop } from 'react-dnd'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { registerPanelBody } from '../panel-bodies'
import {
  groupZoneOf, PANEL_TAB_TYPE, useDndRef,
  type GroupDropZone, type PanelTabDragItem
} from '@fizz/agent-kit/shared/lib/dnd-context'
import type { PaneEdges } from '@fizz/agent-kit/shared/lib/pane-layout'
import { allTabKeys, moveGroup, moveTab, splitTab, usePanelState } from '@fizz/agent-kit/shared/lib/panel-store'
import { PanelGroupHeader } from './PanelGroupHeader'
import { useGroupActions } from './group-actions'

export function PanelGroupView({ groupId, edges }: { groupId: string; edges: PaneEdges }) {
  const tr = useT()
  const state = usePanelState()
  const group = state.groups[groupId]
  const focused = state.activeGroupId === groupId
  const actions = useGroupActions()
  // 拖放 spec 只依赖组 id，避免流式更新期间重新登记落区。同步动作通过 ref 取最新版。
  const activateRef = useRef(actions.activateAndSync)
  activateRef.current = actions.activateAndSync
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const [groupZone, setGroupZone] = useState<GroupDropZone | null>(null)

  const [{ isOver }, bodyDropRef] = useDrop<PanelTabDragItem, void, { isOver: boolean }>(
    () => ({
      accept: PANEL_TAB_TYPE,
      drop: (item, monitor) => {
        if (monitor.didDrop()) return
        const rect = bodyRef.current?.getBoundingClientRect()
        const offset = monitor.getClientOffset()
        setGroupZone(null)
        if (!rect || !offset) return
        const zone = groupZoneOf(rect, offset.x, offset.y)
        if (item.groupId) {
          moveGroup(item.groupId, groupId, zone)
        } else if (zone === 'center') {
          moveTab(item.key, groupId)
          activateRef.current(item.key)
        } else {
          splitTab(item.key, groupId, zone)
        }
      },
      hover: (item, monitor) => {
        if (item.groupId === groupId) {
          setGroupZone(null)
          return
        }
        const rect = bodyRef.current?.getBoundingClientRect()
        const offset = monitor.getClientOffset()
        if (!rect || !offset) return
        setGroupZone(groupZoneOf(rect, offset.x, offset.y))
      },
      collect: (monitor) => ({ isOver: monitor.isOver() })
    }),
    [groupId]
  )
  useEffect(() => {
    if (!isOver) setGroupZone(null)
  }, [isOver])

  // 同一个 DOM 节点既是落区，也是 PanelContentLayer 量取内容位置的基准。
  const bodySetRef = useDndRef<HTMLDivElement>(bodyDropRef, (node) => {
    bodyRef.current = node
    registerPanelBody(groupId, node)
  })

  return (
    <div
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden',
        focused ? 'bg-background' : 'bg-background/60'
      )}
      onPointerDownCapture={() => actions.focusGroup(groupId)}
    >
      <PanelGroupHeader
        group={group} edges={edges} actions={actions} focused={focused}
        canCloseGroup={state.layout.type === 'split'}
        canAutoLayout={allTabKeys(state).length > 1}
      />
      {/* 内容常驻 PanelContentLayer，换组只改坐标，避免重建终端和编辑器。 */}
      <div ref={bodySetRef} data-panel-body={groupId} className="relative min-h-0 flex-1">
        {group.tabIds.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-sm text-muted-foreground">
            <span>{tr('没有打开的标签')}</span>
          </div>
        )}
        {groupZone && (
          <div className="pointer-events-none absolute inset-0 z-20">
            {groupZone === 'center' ? (
              <div className="absolute inset-0 rounded-lg ring-2 ring-primary/40 ring-inset" />
            ) : (
              <div
                className={cn(
                  'absolute rounded-lg bg-primary/10 ring-2 ring-primary/40 ring-inset',
                  groupZone === 'left' && 'inset-y-0 left-0 w-1/2',
                  groupZone === 'right' && 'inset-y-0 right-0 w-1/2',
                  groupZone === 'up' && 'inset-x-0 top-0 h-1/2',
                  groupZone === 'down' && 'inset-x-0 bottom-0 h-1/2'
                )}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
