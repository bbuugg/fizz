/** 会话侧栏接线：窗口化、测量、焦点保留和重排动效统一由 UI 原语提供。 */
import type { ReactNode } from 'react'
import { VirtualList as List } from '@fizz/ui/virtual-list'

export function VirtualList<T extends { id: string }>({ items, renderItem, estimatedHeight, activeId, enabled = true, animateReorder = true }: {
  items: T[]
  renderItem: (item: T) => ReactNode
  estimatedHeight: number
  activeId?: string | null
  enabled?: boolean
  animateReorder?: boolean
}) {
  return <List items={items} getItemKey={item => item.id} renderItem={renderItem}
    estimateSize={estimatedHeight} scrollSelector="[data-sidebar-group-content]"
    activeKey={activeId} enabled={enabled} animateReorder={animateReorder} rowPaddingBottom={2} />
}
