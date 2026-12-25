"use client";

/**
 * 右侧**多标签面板**：与根应用（dogi `features/agent/SidePanel.tsx`）同一套结构与交互。
 *
 * 面板本身不认识任何具体内容：终端 / 工作区文件 / 源代码管理都只是挂上来的一个标签，
 * 以后再加别的视图（日志、预览…）不用改这个组件。它负责：可拖宽度、展开 / 收起动画、
 * 标签组与分栏布局、以及把内容**常挂载**住。
 *
 * 四条硬约束（都是踩出来的，与根应用一致）：
 * 1. 标签内容一律**常挂载**，非活动的用 `hidden` 藏起来 —— 终端卸载等于 xterm 重建、
 *    输出全丢（PTY 还在服务端跑着）。
 * 2. 内容区**宽度固定、外层只裁剪**（外层宽 0 ↔ 目标宽 + `overflow-hidden`）：动画期间
 *    内容不重排，终端不会因为「宽度先归零再长回去」而疯狂 reflow。
 * 3. **拖动期间不加宽度过渡**：过渡追不上指针，右侧会露出一条空白。
 * 4. 宽度过渡只服务于「展开 / 收起」，**跟着容器尺寸**变化的那一次不做过渡（那是「跟着
 *    容器走」，有动画就像被挤了一下）。
 *
 * 两种形态由容器宽度决定：
 * - **挤压**（宽容器）：面板是内容区右侧的兄弟节点，展开时把内容区压窄（最小
 *   `MIN_CONTENT_WIDTH`）；
 * - **覆盖全屏**（窄容器 / 手机，或用户主动点了最大化）：内容区本来就没地方可让（平板
 *   这类小屏也会走这里），面板改为盖在内容之上并铺满容器 —— 所以**调用方必须把它放进
 *   一个 `relative` 的容器**里。
 *
 * 宽度与最大化状态**都按 `scope` 各记一份**（`lib/panel-width.ts` / `lib/panel-maximized.ts`）：
 * 主会话传会话 key，所以每个会话记住自己的面板宽度与是否全屏，开合状态
 * （`panelSessions[sessionKey].sideTab`）与它们同一作用域。
 *
 * `ConversationTab` 给**每个对话标签**各渲染一份本组件（标签自带自己的面板），于是
 * xterm / 文件树 / 未保存的编辑内容在标签之间互不影响、切走也不丢。`parked` 保留给
 * 「同一个面板实例需要临时隐藏」的场景（当前主区域的多标签不再用它 —— 每个标签的面板
 * 本来就各归各的）。详见下面 `parked` 的注释。
 *
 * 展开时的宽度：**这个 scope 还没被拖过时默认占容器的一半**（与左侧内容区各 50%）——
 * 用户一旦拖过就交回他，之后收起再展开、换会话回来都尊重他拖出来的宽度。默认宽度是
 * **按容器实时算**的，窗口变大面板跟着长。默认值**不另存**，而是从「有没有记过宽度」
 * 推出来（`userWidth === null`），所以它天生跟 scope 走 —— 换会话不会把上一个会话的状态
 * 带过来（那正是「切会话面板先撑满再弹回」的成因）。
 *
 * ## 标签支持拖拽排序、分组与分栏
 *
 * 标签两侧 = 同组排序或跨组移动，中间 = 并入目标组；拖到组内容四边 = 拆分出新栏。
 * 分栏树与组归属在组件状态中维护，标签内容单独固定在一层渲染，移动分组时不卸载终端与编辑器。
 * 平铺的标签顺序仍通过 `onReorder` 同步给调用方。
 *
 * ⚠️ 拖拽源用的是 `SIDE_TAB_TYPE`（见 `lib/dnd-context.ts`），**不能复用主区域的
 * `PANEL_TAB_TYPE`**：同一个 manager 上同 type 的话，把侧栏标签拖到主区域标签条上会被当成
 * 分组移动（`moveTab` 拿到一个不属于它的 key）。触摸端不支持 HTML5 原生拖拽，与主区域
 * 标签条同一取舍。
 */
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { useDrag, useDragLayer, useDrop } from 'react-dnd'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ListX, Maximize2, Minimize2, PanelLeftClose, PanelRightClose, PanelTopClose, RefreshCw, Split, SquareX, X } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'
import { ResizeHandle } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { Splitter } from '@fizz/agent-kit/shared/components/PaneSplitter'
import { PanelTab } from '@fizz/agent-kit/shared/components/PanelTab'
import { PanelLayoutMenu } from '@fizz/agent-kit/shared/components/PanelLayoutMenu'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import {
  groupZoneOf,
  horizontalRatio,
  PANEL_TAB_TYPE,
  SIDE_TAB_TYPE,
  useDndRef,
  zoneOf,
  type SideTabDragItem,
  type TabDropZone,
  type GroupDropZone
} from '@fizz/agent-kit/shared/lib/dnd-context'
import { activateTab, alignToTabs, applyAutoLayout, groupOfTab, initialState, moveGroupToGroup, moveTabToGroup, reorderInGroup, splitTabToGroup, type PanelLayoutMode, type PanelLayoutOrientation, type PanelState } from '@fizz/agent-kit/shared/lib/panel-groups'
import { childPaneEdges, collectGroupIds, paneGroupRects, ROOT_EDGES, updateSizes, type PaneEdges, type PaneGroupRect, type PaneNode } from '@fizz/agent-kit/shared/lib/pane-layout'
import { setPanelWidth, usePanelWidth } from '@fizz/agent-kit/shared/lib/panel-width'
import { setPanelMaximized, usePanelMaximized } from '@fizz/agent-kit/shared/lib/panel-maximized'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { sideTabCloseKeys, type SideTabCloseAction } from '@fizz/agent-kit/features/chat/side-panel-actions'

export interface SidePanelTab {
  /** 唯一 key，同时作为「活动标签」的标识 */
  key: string
  /** 标签条上的短名 */
  label: string
  /** 悬停提示：放更完整的描述（如 `终端 · /path/to/ws`） */
  title: string
  icon: ReactNode
  /** 标签内容（常挂载；自己能撑满高度即可） */
  content: ReactNode
  /** 关闭该标签；不传则不显示关闭按钮 */
  onClose?: () => void | Promise<void>
  /** 刷新该标签内容（调用方负责守卫与具体刷新语义） */
  onReload?: () => void | Promise<void>
  /** 内容刷新代号；remount 模式用于重建标签内容，signal 模式交给内容组件自行刷新 */
  reloadNonce?: number
  reloadMode?: 'remount' | 'signal'
  /** 未保存标记（图标左上角黄点，不占位） */
  dirty?: boolean
}

/**
 * 标签条上的**一颗可拖拽标签**。
 *
 * 抽成组件而不是在父层 `tabs.map` 里内联，是因为每颗标签都要自己持有 `useDrag` /
 * `useDrop`（落区高亮是**每颗**的状态）。两侧是排序落点，中间是并入目标组。
 *
 * ⚠️ 触摸端拖不动（HTML5 后端的限制，与主区域标签条同一取舍）。右键菜单可关闭 / 刷新，
 * 但不提供拖拽操作；触屏端仍可通过标签点击切换。
 */
function SideTabItem({
  tab,
  dragType,
  active,
  onActivate,
  tabKeys,
  onDropTab,
  onCloseKeys,
  onElement,
  onMove,
  otherGroups
}: {
  tab: SidePanelTab
  dragType: string
  active: boolean
  onActivate: () => void
  onDropTab: (item: SideTabDragItem, targetKey: string, zone: TabDropZone) => void
  tabKeys: string[]
  onCloseKeys: (keys: string[]) => void
  /** 把节点交回父层：标签条的「把激活标签滚进视口」要用 */
  onElement: (el: HTMLDivElement | null) => void
  onMove: (zone: GroupDropZone, targetGroupId?: string) => void
  otherGroups: Array<{ id: string; label: string }>
}) {
  const elRef = useRef<HTMLDivElement | null>(null)
  const [dropZone, setDropZone] = useState<TabDropZone | null>(null)

  /**
   * 回调走 ref：`useDrag` / `useDrop` 必须用「工厂函数 + 显式 deps」（见
   * `PanelTabItem` 的那段长注释），把每帧都是新引用的回调写进 deps 会让 handlerId
   * 漂掉、落点直接失效。
   */
  const dropTabRef = useRef(onDropTab)
  dropTabRef.current = onDropTab

  const [{ isDragging }, dragRef] = useDrag<SideTabDragItem, void, { isDragging: boolean }>(
    () => ({
      type: dragType,
      item: { key: tab.key },
      collect: (monitor) => ({ isDragging: monitor.isDragging() })
    }),
    [tab.key, dragType]
  )

  const [{ isOver }, dropRef] = useDrop<SideTabDragItem, void, { isOver: boolean }>(
    () => ({
      accept: dragType,
      drop: (item, monitor) => {
        // 落点已被更内层的目标处理过就别重复
        if (monitor.didDrop()) return
        setDropZone(null)
        if (!item.groupId && item.key === tab.key) return
        dropTabRef.current(item, tab.key, zoneOf(horizontalRatio(monitor, elRef.current)))
      },
      hover: (item, monitor) => {
        if (!item.groupId && item.key === tab.key) {
          setDropZone(null)
          return
        }
        const zone = zoneOf(horizontalRatio(monitor, elRef.current))
        setDropZone(zone)
      },
      collect: (monitor) => ({ isOver: monitor.isOver() })
    }),
    [tab.key, dragType]
  )

  // 指针离开本标签时清掉落点提示（`hover` 只在指针仍在本标签上时触发）
  useEffect(() => {
    if (!isOver) setDropZone(null)
  }, [isOver])

  const setRef = useDndRef<HTMLDivElement>(dragRef, dropRef, (node) => {
    elRef.current = node
    onElement(node)
  })
  const tr = useT()
  const close = (action: SideTabCloseAction): void => {
    onCloseKeys(sideTabCloseKeys(tabKeys, tab.key, action))
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <PanelTab
          ref={setRef}
          active={active}
          label={tab.label}
          title={tab.title}
          icon={tab.icon}
          onActivate={onActivate}
          onClose={tab.onClose}
          dirty={tab.dirty}
          className={cn('max-w-52 min-w-28 shrink-0', isDragging && 'opacity-40', dropZone === 'inside' && 'ring-1 ring-primary/60')}
        >
          {/*
            落点提示：插到左 / 右的一条 2px 主色竖线，画在标签**外侧**的间隙里（`-left-1` /
            `-right-1`）—— 画在内侧会压住图标或关闭 ×，而且贴着圆角看着像标签自己长了条边。
          */}
          {(dropZone === 'before' || dropZone === 'after') && (
            <span
              aria-hidden
              className={cn(
                'pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-primary',
                dropZone === 'before' ? '-left-1' : '-right-1'
              )}
            />
          )}
        </PanelTab>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        {tabKeys.length > 1 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger><Split className="size-4" />{tr('拆分')}</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              <ContextMenuItem onSelect={() => onMove('up')}><ArrowUp className="size-4" />{tr('向上拆分')}</ContextMenuItem>
              <ContextMenuItem onSelect={() => onMove('down')}><ArrowDown className="size-4" />{tr('向下拆分')}</ContextMenuItem>
              <ContextMenuItem onSelect={() => onMove('left')}><ArrowLeft className="size-4" />{tr('向左拆分')}</ContextMenuItem>
              <ContextMenuItem onSelect={() => onMove('right')}><ArrowRight className="size-4" />{tr('向右拆分')}</ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        {otherGroups.length > 0 && (
          <ContextMenuSub>
            <ContextMenuSubTrigger>{tr('移动到组')}</ContextMenuSubTrigger>
            <ContextMenuSubContent>
              {otherGroups.map((group) => <ContextMenuItem key={group.id} onSelect={() => onMove('center', group.id)}>{group.label}</ContextMenuItem>)}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        <ContextMenuItem onSelect={() => void tab.onReload?.()}>
          <RefreshCw className="size-4" />
          {tr('刷新')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => close('current')}>
          <X className="size-4" />
          {tr('关闭')}
        </ContextMenuItem>
        {tabKeys.length > 1 && (
          <ContextMenuItem onSelect={() => close('others')}>
            <ListX className="size-4" />
            {tr('关闭其他标签')}
          </ContextMenuItem>
        )}
        {otherGroups.length > 0 && (
          <ContextMenuItem onSelect={() => onCloseKeys(tabKeys)}>
            <PanelTopClose className="size-4" />
            {tr('关闭整个组')}
          </ContextMenuItem>
        )}
        {tabKeys.indexOf(tab.key) > 0 && (
          <ContextMenuItem onSelect={() => close('left')}>
            <PanelLeftClose className="size-4" />
            {tr('关闭左侧标签')}
          </ContextMenuItem>
        )}
        {tabKeys.indexOf(tab.key) < tabKeys.length - 1 && (
          <ContextMenuItem onSelect={() => close('right')}>
            <PanelRightClose className="size-4" />
            {tr('关闭右侧标签')}
          </ContextMenuItem>
        )}
        {tabKeys.length > 1 && (
          <ContextMenuItem onSelect={() => close('all')}>
            <SquareX className="size-4" />
            {tr('关闭全部标签')}
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function SidePanelGroup({
  dragType,
  groupId,
  group,
  tabs,
  onSelect,
  onDropTab,
  onDropGroup,
  onCloseKeys,
  tabElRefs,
  onCollapse,
  maximized,
  onToggleMaximize,
  onApplyLayout,
  otherGroups,
  focused,
  visible
}: {
  dragType: string
  groupId: string
  group: PanelState['groups'][string]
  tabs: SidePanelTab[]
  onSelect: (key: string) => void
  onDropTab: (item: SideTabDragItem, targetKey: string, zone: TabDropZone) => void
  onDropGroup: (item: SideTabDragItem, groupId: string, zone: GroupDropZone) => void
  onCloseKeys: (keys: string[]) => void
  tabElRefs: React.MutableRefObject<Map<string, HTMLDivElement>>
  onCollapse?: () => void
  /** 面板是否处于最大化（覆盖容器）状态 */
  maximized: boolean
  /** 切换最大化；不传则不显示按钮（移动端 / 窄容器本身已是覆盖形态） */
  onToggleMaximize?: () => void
  /** 自动布局；只传给贴着面板右上角的那一组，整块面板一个入口 */
  onApplyLayout?: (mode: PanelLayoutMode, orientation: PanelLayoutOrientation) => void
  otherGroups: Array<{ id: string; label: string }>
  focused: boolean
  visible: boolean
}) {
  const tr = useT()
  const reduceMotion = useReducedMotion()
  const groupRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const dropGroupLatest = useRef(onDropGroup)
  dropGroupLatest.current = onDropGroup
  const [dropZone, setDropZone] = useState<GroupDropZone | null>(null)
  /**
   * 分屏落区只覆盖**内容区**，不包住标签条 —— 与 `PanelGroupView` 一致。
   * 包住标签条的话，拖标签经过标签条时就已经亮起分栏提示框，既盖住排序指示器又容易误分屏。
   */
  const [{ isOver }, contentDropRef] = useDrop<SideTabDragItem, void, { isOver: boolean }>(
    () => ({
      accept: dragType,
      drop: (item, monitor) => {
        if (monitor.didDrop()) return
        const rect = contentRef.current?.getBoundingClientRect()
        const point = monitor.getClientOffset()
        if (!rect || !point) return
        dropGroupLatest.current(item, groupId, groupZoneOf(rect, point.x, point.y))
        setDropZone(null)
      },
      hover: (_item, monitor) => {
        const rect = contentRef.current?.getBoundingClientRect()
        const point = monitor.getClientOffset()
        if (rect && point) setDropZone(groupZoneOf(rect, point.x, point.y))
      },
      collect: (monitor) => ({ isOver: monitor.isOver() })
    }),
    [groupId, dragType]
  )
  const setContentRef = useDndRef<HTMLDivElement>(contentDropRef, (node) => {
    contentRef.current = node
  })
  const [, groupDragRef] = useDrag<SideTabDragItem, void>(() => ({
    type: dragType,
    item: { key: group.tabIds[0] ?? '', groupId },
    canDrag: group.tabIds.length > 0
  }), [dragType, groupId, group.tabIds[0], group.tabIds.length])
  const setStripRef = useDndRef<HTMLDivElement>(groupDragRef)
  useEffect(() => {
    if (!isOver) setDropZone(null)
  }, [isOver])
  const groupTabs = group.tabIds.flatMap((key) => {
    const tab = tabs.find((candidate) => candidate.key === key)
    return tab ? [tab] : []
  })

  useEffect(() => {
    if (!group.activeTabId) return
    const el = tabElRefs.current.get(group.activeTabId)
    const strip = groupRef.current?.querySelector<HTMLElement>('[data-side-tab-strip]')
    if (!el || !strip) return
    const stripRect = strip.getBoundingClientRect()
    const tabRect = el.getBoundingClientRect()
    if (tabRect.left < stripRect.left) strip.scrollLeft += tabRect.left - stripRect.left
    else if (tabRect.right > stripRect.right) strip.scrollLeft += tabRect.right - stripRect.right
  }, [group.activeTabId, tabElRefs, visible])

  return (
    <div
      ref={groupRef}
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <div className={cn('relative z-10 flex h-9 shrink-0 items-center gap-1 px-2', focused && 'bg-background')}>
        <div ref={setStripRef} data-side-tab-strip className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto no-scrollbar">
          <AnimatePresence initial={false}>
            {groupTabs.map((tab) => (
              <motion.div
                key={tab.key}
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 'auto', opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.2, 0, 0, 1] }}
                className="flex h-full shrink-0 items-center overflow-hidden"
              >
                <SideTabItem
                  tab={tab}
                  dragType={dragType}
                  active={tab.key === group.activeTabId}
                  onActivate={() => onSelect(tab.key)}
                  onDropTab={onDropTab}
                  onMove={(zone, targetGroupId) => onDropGroup({ key: tab.key }, targetGroupId ?? groupId, zone)}
                  otherGroups={otherGroups}
                  tabKeys={group.tabIds}
                  onCloseKeys={onCloseKeys}
                  onElement={(el) => {
                    if (el) tabElRefs.current.set(tab.key, el)
                    else tabElRefs.current.delete(tab.key)
                  }}
                />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        {onApplyLayout && (
          <PanelLayoutMenu
            triggerClassName="size-6 rounded p-1 hover:bg-foreground/10 hover:text-foreground"
            onApply={onApplyLayout}
          />
        )}
        {onToggleMaximize && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={tr(maximized ? '退出最大化' : '最大化面板')}
                title={tr(maximized ? '退出最大化' : '最大化面板')}
                className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                onClick={onToggleMaximize}
              >
                {maximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{tr(maximized ? '退出最大化' : '最大化面板')}</TooltipContent>
          </Tooltip>
        )}
        {onCollapse && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={tr('收起面板')}
                title={tr('收起面板')}
                className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                onClick={onCollapse}
              >
                <X className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{tr('收起面板')}</TooltipContent>
          </Tooltip>
        )}
      </div>
      <div
        ref={setContentRef}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        {/*
          落区提示：四边 = **半格**高亮块（与 `PanelGroupView` 同一套样式）。
          不能画成 1/4 —— 拆分落值永远是 1:1，提示画四分之一会让人以为会按 1:3 分
          （用户报过「上下分栏，分割线却偏上」：其实那条线只是这个提示的下沿）。
        */}
        {dropZone && (
          <div aria-hidden className="pointer-events-none absolute inset-0 z-20">
            {dropZone === 'center' ? (
              <div className="absolute inset-0 rounded-lg ring-2 ring-primary/40 ring-inset" />
            ) : (
              <div
                className={cn(
                  'absolute rounded-lg bg-primary/10 ring-2 ring-primary/40 ring-inset',
                  dropZone === 'left' && 'inset-y-0 left-0 w-1/2',
                  dropZone === 'right' && 'inset-y-0 right-0 w-1/2',
                  dropZone === 'up' && 'inset-x-0 top-0 h-1/2',
                  dropZone === 'down' && 'inset-x-0 bottom-0 h-1/2'
                )}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function SidePanelContentSlot({
  tab,
  region,
  active,
  dragging,
  onFocus
}: {
  tab: SidePanelTab
  /** 这个组在整块面板里的区域（比例）；位置直接用 CSS 百分比，随容器同帧变化 */
  region?: PaneGroupRect
  active: boolean
  dragging: boolean
  onFocus?: () => void
}) {
  return (
    <div
      className={cn('absolute overflow-hidden', !active && 'hidden')}
      onPointerDownCapture={onFocus}
      onFocusCapture={onFocus}
      style={region
        ? {
            left: `${region.left * 100}%`,
            top: `calc(${region.top * 100}% + ${SIDE_PANEL_HEADER_HEIGHT}px)`,
            width: `${region.width * 100}%`,
            height: `calc(${region.height * 100}% - ${SIDE_PANEL_HEADER_HEIGHT}px)`,
            pointerEvents: active && !dragging ? 'auto' : 'none'
          }
        : { display: 'none' }}
    >
      {tab.content}
    </div>
  )
}

function SidePanelPane({
  node,
  edges = ROOT_EDGES,
  renderGroup,
  onResize,
  onDraggingChange
}: {
  node: PaneNode
  /** 这一格贴着面板的哪几条边：右上角那格负责放最大化 / 收起按钮 */
  edges?: PaneEdges
  renderGroup: (groupId: string, edges: PaneEdges) => ReactNode
  onResize: (splitId: string, sizes: number[]) => void
  onDraggingChange: (dragging: boolean) => void
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  if (node.type === 'leaf') return <div className="flex min-h-0 min-w-0 flex-1">{renderGroup(node.groupId, edges)}</div>
  return (
    <div ref={containerRef} className={cn('flex min-h-0 min-w-0 flex-1', node.direction === 'row' ? 'flex-row' : 'flex-col')}>
      {node.children.map((child, index) => (
        <Fragment key={child.id}>
          <div className="flex min-h-0 min-w-0" style={{ flexGrow: node.sizes[index] ?? 1, flexBasis: 0 }}>
            <SidePanelPane node={child} edges={childPaneEdges(edges, node, index)} renderGroup={renderGroup} onResize={onResize} onDraggingChange={onDraggingChange} />
          </div>
          {index < node.children.length - 1 && <Splitter split={node} index={index} containerRef={containerRef} onResize={onResize} onDraggingChange={onDraggingChange} />}
        </Fragment>
      ))}
    </div>
  )
}


/** 每组标签条高度（`h-9`）；内容槽从组区域顶部让出这段高度 */
const SIDE_PANEL_HEADER_HEIGHT = 36
const PANEL_MIN_WIDTH = 380
/** 内容区最小宽度 —— 同时是面板拖拽的上限（「别把对话区挤没」） */
const MIN_CONTENT_WIDTH = 320
/** 容器窄于这个宽度就不挤压了，改为覆盖 */
const OVERLAY_THRESHOLD = 760

/**
 * 量出容器的可用宽度（面板要按它算默认宽度与拖拽上限）。
 *
 * 用**回调 ref** 而不是 `useRef` + effect：节点是「有条件渲染」的（工作台在目标没就绪时
 * 返回 null），ref 挂上 / 摘下都要重新接观察器，只在挂载时接一次会永远测不到宽度。
 * 量到的第一时间同步一次，避免首帧按兜底宽度画、下一帧才跳到真实宽度（面板会闪一下）。
 */
export function useContainerWidth(): [React.RefCallback<HTMLDivElement>, number] {
  const [width, setWidth] = useState(0)
  const observerRef = useRef<ResizeObserver | null>(null)

  const ref = useCallback((el: HTMLDivElement | null): void => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!el) return
    const sync = (flush: boolean): void => {
      const w = el.clientWidth
      if (w <= 0) return
      // 窗口拖拽时 ResizeObserver 在绘制前回调；普通 setState 会被 React 排到下一帧，
      // 于是外框已经按新容器排版、按宽度算出来的面板还停在上一帧（每帧闪一下/弹跳）。
      // 这里同步提交，保证同一帧绘制前宽度就追上容器。
      if (flush) flushSync(() => setWidth(w))
      else setWidth(w)
    }
    sync(false)
    const ro = new ResizeObserver(() => sync(true))
    ro.observe(el)
    observerRef.current = ro
  }, [])

  useEffect(() => () => observerRef.current?.disconnect(), [])

  return [ref, width]
}

export function SidePanel({
  open,
  tabs,
  onCloseKeys,
  activeKey,
  onSelect,
  onCollapse,
  onReorder,
  containerWidth,
  scope,
  parked = false,
  className
}: {
  /** 是否展开：收起只把宽度裁到 0，标签一个不关、内容全部保留 */
  open: boolean
  tabs: SidePanelTab[]
  /** 批量关闭入口；调用方按标签逐个执行关闭守卫 */
  onCloseKeys: (keys: string[]) => void
  /** 活动标签 key（展开时才有意义） */
  activeKey: string | null
  onSelect: (key: string) => void
  /** 收起面板（不关任何标签） */
  onCollapse: () => void
  /**
   * 拖拽重排：把 `fromKey` 挪到 `targetKey` 的前 / 后。
   *
   * 不传时分组内仍可拖拽排序 / 分栏；只是不会同步更新调用方的平铺 `tabOrder`。
   * 当前排序属于内存中的面板现场，刷新后由调用方传入的标签顺序重新初始化。
   */
  onReorder?: (fromKey: string, targetKey: string, at: 'before' | 'after') => void
  /** 内容区实测宽度：算默认宽度与拖拽上限 */
  containerWidth: number
  /**
   * 宽度的作用域：主会话传**会话 key**（于是每个会话各记一份宽度）、容器工作台传固定串。
   * 必须与「开合状态」同一作用域，否则两边对不上（见文件头）。
   */
  scope: string
  /**
   * 「停放」：这个面板属于**别的**会话，当前看不见，但**必须保持挂载**。
   *
   * 为什么要它：终端的 xterm 实例、文件树的展开状态、编辑器里**未保存**的内容都只存在于
   * 组件内存里。会话终端可以重新接回进程，但本地选区和滚动位置仍会丢失。
   * 所以切会话不能卸载面板，只能把它 `hidden` 掉（与本组件内部对标签的处理同一手法）。
   *
   * 代价只是隐藏期间不参与布局：xterm 在 `display:none` 下尺寸为 0，回到可见时由它内部的
   * ResizeObserver 重新 fit 并回写 PTY 尺寸（见 TerminalPanel）。
   *
   * 停放期间不渲染拖拽条、不吃指针事件（`pointer-events-none`）——
   * 免得一条看不见的抓手混在可见面板旁边，也能防止误点击穿透到看不见的面板上。
   */
  parked?: boolean
  className?: string
}) {
  const isMobile = useIsMobile()
  // 多个对话可同时分屏；files / browser 等 key 在各 SidePanel 中重复，不能只按 key 隔离。
  const panelId = useId()
  const dragType = `${SIDE_TAB_TYPE}/${panelId}`
  /**
   * 用户为**这个 scope** 拖过的宽度；`null` = 没拖过（展开时按容器一半给）。
   *
   * 默认宽度刻意**不另存 state**（旧实现拿 `useState` + 「open 由 false 变 true 就
   * 撑满」的 effect）：scope 一换，「上轮是不是展开着」与「这是不是一次新的展开」就分不
   * 出来了 —— 切到面板开着的会话会被当成「用户刚展开」而重放一遍，面板于是「先撑
   * 满、再弹回用户拖过的宽度」。宽度既然按 scope 存了，默认还是用户值直接由它推出来，
   * 天然不串。
   */
  const userWidth = usePanelWidth(scope)
  /** 全屏状态也按 scope 持久化：下次打开面板 / 切回该会话时恢复上次的最大化状态 */
  const maximized = usePanelMaximized(scope)
  const setMaximized = (value: boolean): void => setPanelMaximized(scope, value)
  const [panelState, setPanelState] = useState<PanelState>(() => initialState(tabs.map((tab) => tab.key)))
  const keysSignature = JSON.stringify(tabs.map((tab) => tab.key))
  const tabKeys = useMemo<string[]>(() => JSON.parse(keysSignature), [keysSignature])
  const aligned = useMemo(() => alignToTabs(panelState, tabKeys), [panelState, tabKeys])
  useEffect(() => {
    setPanelState((current) => {
      const next = alignToTabs(current, tabKeys)
      return activeKey ? activateTab(next, activeKey) : next
    })
  }, [activeKey, tabKeys])
  const selectTab = (key: string): void => {
    setPanelState((current) => activateTab(alignToTabs(current, tabKeys), key))
    onSelect(key)
  }
  const changePanelState = (update: (current: PanelState) => PanelState): void => {
    setPanelState((current) => update(alignToTabs(current, tabKeys)))
  }
  /** 正在拖动：拖动期间关掉宽度过渡（见文件头约束 3） */
  const [dragging, setDragging] = useState(false)
  const [resizingSplit, setResizingSplit] = useState(false)

  /**
   * 上一次渲染的容器宽度。ref **只在 effect 里推进**（渲染期不写 ref）：于是「本次提交
   * 容器宽度变了吗」在 StrictMode 的双渲染下答案一致（见文件头约束 4）。
   */
  const prevContainerRef = useRef(containerWidth)
  const containerChanged = prevContainerRef.current !== containerWidth
  useEffect(() => {
    prevContainerRef.current = containerWidth
  }, [containerWidth])

  const effectiveContainer = containerWidth > 0 ? containerWidth : 1200
  const overlay = isMobile || containerWidth < OVERLAY_THRESHOLD || maximized
  /** 移动端与窄容器本身就是覆盖形态，最大化没有意义 */
  const canMaximize = !isMobile && containerWidth >= OVERLAY_THRESHOLD
  /**
   * 挤压形态下的宽度上限：既要给对话区留 `MIN_CONTENT_WIDTH`，又不能超过当前容器 ——
   * 分栏后某一栏被拖得很窄时（容器可能小于 `PANEL_MIN_WIDTH`），如果仍按最小面板宽度
   * 画，面板会溢出本栏并被右侧分栏盖住（用户反馈「右栏遮住左栏 Side Panel」）。
   */
  const maxWidth = Math.min(effectiveContainer, Math.max(PANEL_MIN_WIDTH, effectiveContainer - MIN_CONTENT_WIDTH))
  /** 容器窄到不足最小面板宽度时，最小宽度也要跟着降到容器宽度，始终夹在 [0, 容器] 内 */
  const panelMinWidth = Math.min(PANEL_MIN_WIDTH, maxWidth)
  /**
   * 挤压形态下的宽度。
   *
   * 没拖过（`userWidth === null`）→ **默认占容器的一半**（与左侧会话区各 50%），按容器
   * 实时算：窗口变大面板跟着长，不会卡在打开那一刻算出的旧值。
   * 拖过 → 夹到 [最小宽度, 上限] 之间：容器变窄时上限会跟着降，面板跟着收缩。
   *
   * 拖拽期间也照旧夹死：`ResizeHandle` 提交上来的就是合法值（不再有越界值），
   * 松手即收尾，所以这里不需要为「回弹」留任何余量。
   */
  const defaultWidth = Math.round(effectiveContainer / 2)
  const flowWidth =
    userWidth === null
      ? Math.round(Math.min(maxWidth, Math.max(panelMinWidth, defaultWidth)))
      : Math.round(Math.min(maxWidth, Math.max(panelMinWidth, userWidth)))
  /**
   * 覆盖形态：直接铺满容器宽度。
   *
   * 之前这里还套了一层 OVERLAY_MAX_WIDTH（520px）：中等屏幕（520~760px）下面板只到 520，
   * 右侧留一条空，看起来像「浮在一边没占满」。覆盖形态的语义就是盖住内容区，
   * 容器多大就铺多大（再宽就走挤压形态了，不会进这里）。
   */
  const overlayWidth = Math.round(containerWidth > 0 ? containerWidth : PANEL_MIN_WIDTH)
  const width = overlay ? overlayWidth : flowWidth

  /** 用户拖宽度 = 记到这个 scope 上（也就等于退出撑满：记过宽度就不撑满了） */
  const handleResize = (next: number): void => {
    setPanelWidth(scope, next)
  }

  /** 每颗标签的元素 ref：各组的活动标签要滚回自己的可视区域 */
  const tabElRefs = useRef(new Map<string, HTMLDivElement>())
  /** 每个组在整块面板里的比例区域：内容槽直接写 CSS 百分比，随容器同帧变化 */
  const groupRects = useMemo(() => paneGroupRects(aligned.layout), [aligned.layout])
  const dropTab = (item: SideTabDragItem, targetKey: string, zone: TabDropZone): void => {
    const targetGroup = Object.values(aligned.groups).find((group) => group.tabIds.includes(targetKey))
    if (!targetGroup || !groupOfTab(aligned, item.key)) return
    if (item.groupId) {
      dropIntoGroup(item, targetGroup.id, 'center')
      return
    }
    if (item.key === targetKey) return
    if (zone === 'inside') {
      const sourceGroupId = groupOfTab(aligned, item.key)
      changePanelState((current) => sourceGroupId === targetGroup.id
        ? activateTab(current, item.key)
        : moveTabToGroup(current, item.key, targetGroup.id))
      if (sourceGroupId !== targetGroup.id) {
        const lastKey = targetGroup.tabIds[targetGroup.tabIds.length - 1]
        if (lastKey && lastKey !== item.key) onReorder?.(item.key, lastKey, 'after')
      }
      selectTab(item.key)
      return
    }
    const sourceGroupId = groupOfTab(aligned, item.key)
    if (sourceGroupId === targetGroup.id) {
      const idx = targetGroup.tabIds.indexOf(targetKey) + (zone === 'after' ? 1 : 0)
      changePanelState((current) => reorderInGroup(current, targetGroup.id, item.key, idx))
    } else {
      const idx = targetGroup.tabIds.indexOf(targetKey) + (zone === 'after' ? 1 : 0)
      changePanelState((current) => moveTabToGroup(current, item.key, targetGroup.id, idx))
    }
    selectTab(item.key)
    // Keep legacy caller order in sync when supplied; caller continues to own the tab inventory.
    onReorder?.(item.key, targetKey, zone === 'before' ? 'before' : 'after')
  }

  const dropIntoGroup = (item: SideTabDragItem, groupId: string, zone: GroupDropZone): void => {
    const sourceGroupId = groupOfTab(aligned, item.key)
    if (!sourceGroupId) return
    if (item.groupId) {
      if (item.groupId === groupId) return
      const moving = aligned.groups[item.groupId]
      if (!moving) return
      changePanelState((current) => moveGroupToGroup(current, item.groupId!, groupId, zone))
      if (moving.activeTabId) selectTab(moving.activeTabId)
      return
    }
    if (sourceGroupId === groupId && zone === 'center') {
      changePanelState((current) => activateTab(current, item.key))
      selectTab(item.key)
      return
    }
    if (zone === 'center') {
      changePanelState((current) => moveTabToGroup(current, item.key, groupId))
    } else {
      changePanelState((current) => splitTabToGroup(current, item.key, groupId, zone))
    }
    selectTab(item.key)
    const target = aligned.groups[groupId]
    const at = target?.tabIds[target.tabIds.length - 1]
    if (at && at !== item.key) onReorder?.(item.key, at, 'after')
  }

  const resizeSplit = (splitId: string, sizes: number[]): void => {
    setPanelState((current) => ({ ...current, layout: updateSizes(current.layout, splitId, sizes) }))
  }
  const applyLayout = (mode: PanelLayoutMode, orientation: PanelLayoutOrientation): void => {
    changePanelState((current) => applyAutoLayout(current, mode, orientation))
  }
  /**
   * 拖拽标签时让内容层让开指针，保证拖到组车身时不会被 iframe / webview 吞掉 dragover。
   * 与主区域 PanelContentLayer 使用同一个全局 monitor 约定；主区域标签拖到侧栏面板上时
   * 也要让开（内容槽的内联 `pointer-events: auto` 会挡住主区域落区）。
   */
  const draggingTab = useDragLayer(
    (monitor) => monitor.isDragging() && (String(monitor.getItemType()).startsWith(`${SIDE_TAB_TYPE}/`) || monitor.getItemType() === PANEL_TAB_TYPE)
  )

  return (
    // 停放中的面板整体 `hidden`（display:none）：不占位、不渲染，但组件不卸载
    <div hidden={parked} className={cn('flex min-h-0 shrink-0', parked && 'pointer-events-none')}>
      {/* 拖拽条在面板**左侧**：往左拖才是把它拉宽。收起时不渲染，免得留一条无用的抓手。
          覆盖形态不给拖拽条 —— 那时宽度跟着容器走（见文件头）。停放中的面板同样不给。 */}
      {open && !overlay && !parked && (
        <ResizeHandle
          invert
          width={width}
          min={panelMinWidth}
          max={maxWidth}
          onResize={handleResize}
          onDragStart={() => setDragging(true)}
          onDragEnd={() => setDragging(false)}
        />
      )}
      <div
        aria-hidden={!open}
        className={cn(
          'shrink-0 overflow-hidden',
          !dragging && !containerChanged && 'transition-[width] duration-200 ease-out',
          !open && 'pointer-events-none',
          /*
           * 拖拽中整块面板**不吃指针事件**。
           *
           * 面板里可能有预览的 `<iframe>` / `<webview>`（`PreviewPane`）：光标往右一进到
           * guest 里，window 上的 `pointermove` 就全被它吞掉 —— 拖拽条不再收事件，宽度卡在
           * 原地，等指针离开 guest 又猛跳一大段，看起来就是「不跟手」。跨源文档上
           * `setPointerCapture` 在部分 Chromium 版本里对这种 guest 也无效，只能靠这一层挡
           * （用户报过「预览里的页面一打开，侧栏拖宽度就不跟手」）。
           *
           * 拖拽窗口很短，期间面板内的按钮 / 页面不响应指针是可以接受的代价。
           */
          dragging && 'pointer-events-none',
          overlay ? 'absolute inset-y-0 right-0 z-30' : 'relative',
          className
        )}
        style={{ width: open ? width : 0 }}
      >
        {/* 内容区固定宽度：外层只裁剪、不动里面的排版（见文件头约束 2）。
            覆盖形态下它铺满整个容器，左边框会变成一条贴在屏幕边缘的多余竖线 —— 那时不给。 */}
        <div
          data-panel-root
          style={{ width }}
          className={cn(
            'relative flex h-full flex-col overflow-hidden bg-surface-1',
            // 最大化 / 退出最大化时内外层宽度一起过渡：两者同起点、同终值、同时长，
            // 动画期间不会错开（之前只有外层过渡、内层瞬变，退出最大化时右侧多出一截
            // 空白，把内层的 shadow 放大成一条暗带）。展开 / 收起的宽度变化只在外层，
            // 内层目标值不变，不会跟着重排。
            !dragging && !containerChanged && 'transition-[width] duration-200 ease-out',
            !overlay && 'border-l border-border/70'
          )}
        >
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <SidePanelPane
              node={aligned.layout}
              onResize={resizeSplit}
              onDraggingChange={setResizingSplit}
              renderGroup={(groupId, edges) => {
                const group = aligned.groups[groupId]
                if (!group) return null
                // 最大化 / 收起按钮始终落在整块面板的右上角（类似 Windows 窗口控制区），
                // 分栏后只有「贴着顶边且贴着右边」的那一组拿得到；按钮在它的标签条行尾，
                // 自然会占位（标签条不会延伸到按钮下面）。
                const ownsControls = edges.touchesTop && edges.touchesRight
                return (
                  <SidePanelGroup
                    dragType={dragType}
                    groupId={groupId}
                    group={group}
                    tabs={tabs}
                    onSelect={selectTab}
                    onDropTab={dropTab}
                    onDropGroup={dropIntoGroup}
                    onCloseKeys={onCloseKeys}
                    tabElRefs={tabElRefs}
                    focused={groupId === aligned.activeGroupId}
                    visible={open && !parked}
                    otherGroups={collectGroupIds(aligned.layout).filter((id) => id !== groupId).map((id) => ({
                      id,
                      label: aligned.groups[id].tabIds.map((key) => tabs.find((tab) => tab.key === key)?.label ?? key).join(' · ')
                    }))}
                    // 收起只关面板，不改写全屏偏好：下次展开仍是上次的最大化状态
                    onCollapse={ownsControls ? onCollapse : undefined}
                    maximized={maximized}
                    onToggleMaximize={canMaximize && ownsControls ? () => setMaximized(!maximized) : undefined}
                    onApplyLayout={ownsControls && tabs.length > 1 ? applyLayout : undefined}
                  />
                )
              }}
            />
            <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
              {tabs.map((tab) => {
                const groupId = groupOfTab(aligned, tab.key)
                const group = groupId ? aligned.groups[groupId] : undefined
                const active = Boolean(group && group.activeTabId === tab.key)
                return (
                  <SidePanelContentSlot
                    key={`${tab.key}:${tab.reloadMode === 'remount' ? tab.reloadNonce ?? 0 : 0}`}
                    tab={tab}
                    region={groupId ? groupRects[groupId] : undefined}
                    active={active}
                    dragging={draggingTab || dragging || resizingSplit}
                    // 已经是当前标签就不再响应焦点 / 点击：Portal 里的焦点事件会沿 React 树冒泡到这里，
                    // 无脑 selectTab 会让「父级重渲 → 子级重挂 / 再聚焦 → 又冒泡」变成无限更新循环
                    onFocus={active ? undefined : () => selectTab(tab.key)}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
