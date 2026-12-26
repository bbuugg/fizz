import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, Trash2 } from 'lucide-react'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { CLICK_SUPPRESS_MS, DRAG_THRESHOLD, FILL_MIN_HEIGHT, IconTip, ROW_ACTION, type T } from './common'
import { ApiHistoryRow } from './ApiHistoryRow'
import type { ApiHistoryEntry } from '../shared/types'

/**
 * 历史记录组：贴在侧栏底部，版式与「已归档」会话组同构。
 *
 * - 默认收起，只占一行组标题；标题常驻（没有历史时也画，避免增删历史时布局跳动）；
 * - 展开后标题行就是高度把手：上下拖动改这组自己的高度，拖过之后固定成像素值、
 *   组内自己滚，差额由上面的请求区（`flex: 1`）吸收；
 * - 收起时内容仍挂载（动画需要），用 `inert` 摘出 Tab 链。
 */
function ApiHistoryGroup({
  t,
  history,
  open,
  onToggle,
  height,
  onHeight,
  onOpenEntry,
  onDeleteEntry,
  onClearHistory
}: {
  t: T
  history: ApiHistoryEntry[]
  open: boolean
  onToggle: () => void
  height: number | undefined
  onHeight: (height: number) => void
  onOpenEntry: (entry: ApiHistoryEntry) => void
  onDeleteEntry: (entry: ApiHistoryEntry) => void
  onClearHistory: () => void
}) {
  const [dragging, setDragging] = useState(false)
  /** 没拖过时的自然高度（按内容高度、最多占容器一半），与宿主 SidebarGroup 的 half 口径一致 */
  const [naturalHeight, setNaturalHeight] = useState(0)
  const contentRef = useRef<HTMLDivElement>(null)
  const naturalRef = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const suppressClickUntil = useRef(0)

  useLayoutEffect(() => {
    const content = contentRef.current
    const natural = naturalRef.current
    if (!content || !natural) return
    const container = content.parentElement
    if (!container) return
    const measure = (): void => {
      const style = getComputedStyle(content)
      const number = (value: string): number => Number.parseFloat(value) || 0
      const inset =
        number(style.paddingTop) +
        number(style.paddingBottom) +
        number(style.borderTopWidth) +
        number(style.borderBottomWidth)
      const parentStyle = getComputedStyle(container)
      const available =
        container.clientHeight -
        number(parentStyle.paddingTop) -
        number(parentStyle.paddingBottom)
      setNaturalHeight(
        Math.max(0, Math.min(natural.getBoundingClientRect().height + inset, available / 2))
      )
    }
    const observer = new ResizeObserver(measure)
    observer.observe(natural)
    observer.observe(container)
    measure()
    return () => observer.disconnect()
  }, [])

  const onHeaderPointerDown = useDragResize<{ startHeight: number; maxHeight: number }>({
    axis: 'y',
    cursor: 'grab',
    onStart: (e) => {
      if (!open) return null
      const content = e.currentTarget.nextElementSibling as HTMLElement | null
      const container = e.currentTarget.parentElement
      if (!content || !container) return null
      // 上限 = 容器高度 - 所有非内容区（标题行）高度 - 请求区最小高度
      const contents = Array.from(
        container.querySelectorAll<HTMLElement>('[data-sidebar-group-content]')
      )
      const contentHeight = contents.reduce(
        (sum, el) => sum + el.getBoundingClientRect().height,
        0
      )
      const headersHeight = Math.max(0, container.clientHeight - contentHeight)
      moved.current = false
      suppressClickUntil.current = 0
      return {
        startHeight: content.getBoundingClientRect().height,
        maxHeight: Math.max(
          FILL_MIN_HEIGHT,
          container.clientHeight - headersHeight - FILL_MIN_HEIGHT
        )
      }
    },
    onMove: (delta, drag) => {
      if (!moved.current) {
        if (Math.abs(delta) < DRAG_THRESHOLD) return
        moved.current = true
        setDragging(true)
      }
      const minHeight = Math.min(drag.startHeight, FILL_MIN_HEIGHT)
      onHeight(Math.max(minHeight, Math.min(drag.maxHeight, drag.startHeight - delta)))
    },
    onEnd: () => {
      if (!moved.current) return
      suppressClickUntil.current = Date.now() + CLICK_SUPPRESS_MS
      setDragging(false)
    }
  })

  const handleToggle = (): void => {
    if (Date.now() < suppressClickUntil.current) return
    onToggle()
  }

  const sizeStyle = open
    ? height !== undefined
      ? {
          flex: `0 0 ${height}px`,
          minHeight: Math.min(height, FILL_MIN_HEIGHT),
          opacity: 1
        }
      : { flex: `0 1 ${naturalHeight}px`, maxHeight: '50%', opacity: 1 }
    : { flex: '0 1 0px', maxHeight: '50%', opacity: 0 }

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        title={open ? t('拖动调整高度') : undefined}
        onPointerDown={open ? onHeaderPointerDown : undefined}
        onClick={handleToggle}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handleToggle()
          }
        }}
        className={cn(
          'group/header flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 transition-colors hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
          !dragging && 'cursor-pointer',
          open && 'touch-none',
          dragging && 'cursor-grab select-none [-webkit-touch-callout:none]'
        )}
      >
        <span className="truncate text-xs font-medium text-muted-foreground">
          {t('历史记录')}
        </span>
        {history.length > 0 && (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            ({history.length})
          </span>
        )}
        <span
          className={cn(
            ROW_ACTION,
            'flex shrink-0 items-center justify-center opacity-0 group-hover/header:opacity-100 group-focus-visible/header:opacity-100 max-md:opacity-100'
          )}
        >
          <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        </span>
        {history.length > 0 && (
          <div
            className="ml-auto flex shrink-0 items-center"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <IconTip label={t('清空历史')}>
              <button
                type="button"
                aria-label={t('清空历史')}
                onClick={onClearHistory}
                className={cn(
                  ROW_ACTION,
                  'opacity-0 group-hover/header:opacity-100 group-focus-visible/header:opacity-100 max-md:opacity-100'
                )}
              >
                <Trash2 className="size-3.5" />
              </button>
            </IconTip>
          </div>
        )}
      </div>
      <div
        ref={contentRef}
        data-sidebar-group-content=""
        inert={!open}
        className={cn(
          'flex min-h-0 flex-col pb-2',
          open ? 'overflow-auto no-scrollbar' : 'overflow-hidden',
          !dragging &&
            'transition-[flex-grow,flex-basis,min-height,max-height,opacity] duration-200 ease-out motion-reduce:transition-none'
        )}
        style={sizeStyle}
      >
        <div ref={naturalRef} data-sidebar-group-natural="" className="flex shrink-0 flex-col gap-0.5">
          {history.map((h) => (
            <ApiHistoryRow
              key={h.id}
              t={t}
              entry={h}
              onOpen={() => onOpenEntry(h)}
              onDelete={() => onDeleteEntry(h)}
            />
          ))}
        </div>
      </div>
    </>
  )
}

export { ApiHistoryGroup }
