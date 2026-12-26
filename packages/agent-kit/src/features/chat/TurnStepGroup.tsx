import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useStickToBottom } from 'use-stick-to-bottom'
import { CircleCheck, Clock, ChevronDown, ChevronUp, Square } from 'lucide-react'
import { Loader } from '@fizz/agent-kit/shared/ai-elements/loader'
import { WorkingOrb } from '@fizz/ui/working-orb'
import { buttonVariants } from '@fizz/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'
import { ReasoningPreview } from '@fizz/agent-kit/shared/ai-elements/reasoning'
import { useToolHeadIcon } from '@fizz/agent-kit/shared/ai-elements/tool'
import { useConversationOptional } from '@fizz/agent-kit/shared/ai-elements/conversation'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { AutoHideScrollbar } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import {
  resolveInitialFoldOpen,
  shouldAutoCollapseGroup,
  useMessageDisplayPrefs
} from '@fizz/agent-kit/shared/lib/message-display-prefs'
import { useMessageFoldOpen } from '@fizz/agent-kit/features/chat/message-fold-state'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle
} from '@fizz/ui/trace'

export function TurnStepGroup({
  tool,
  label,
  preview,
  active = false,
  live = false,
  thinking = false,
  stepCount = 0,
  failedCount = 0,
  awaiting = false,
  onStop,
  foldStateKey,
  defaultOpen = false,
  turnDone = false,
  textOutputReached = false,
  children
}: {
  tool?: { toolName: string; acpKind?: string; toolIcon?: string }
  label: string
  stepCount?: number
  failedCount?: number
  awaiting?: boolean
  preview?: { text: string; lineKey: number }
  active?: boolean
  live?: boolean
  thinking?: boolean
  onStop?: () => void
  /** 跨流式消息 id 替换保留的开合状态键。 */
  foldStateKey?: string
  /** 由消息列表按该组内容和默认策略算出的首次开合值。 */
  defaultOpen?: boolean
  /** 整轮是否已经结束（不是某个工具步骤结束）。 */
  turnDone?: boolean
  /** 该过程组之后是否已出现正文，用于正文输出时自动收起。 */
  textOutputReached?: boolean
  children: ReactNode
}) {
  const tr = useT()
  const displayPrefs = useMessageDisplayPrefs()
  const initialOpen = resolveInitialFoldOpen(
    defaultOpen,
    displayPrefs.group.autoCollapse,
    { itemDone: false, turnDone, textOutputReached }
  )
  const [open, setOpen] = useMessageFoldOpen(foldStateKey, initialOpen,
    displayPrefs.group.autoCollapse === 'turn-end' && turnDone ? 'turn-end'
      : displayPrefs.group.autoCollapse === 'text-output' && textOutputReached ? 'text-output' : undefined)
  const previousStatus = useRef({ turnDone, textOutputReached })
  useEffect(() => {
    if (
      shouldAutoCollapseGroup(
        displayPrefs.group.autoCollapse,
        previousStatus.current,
        { turnDone, textOutputReached }
      )
    ) {
      setOpen(false)
    }
    previousStatus.current = { turnDone, textOutputReached }
  }, [turnDone, textOutputReached, displayPrefs.group.autoCollapse, setOpen])
  // 消息区的滚动上下文（可能不在 Conversation 里，拿不到就退化成空操作）
  const conversation = useConversationOptional()
  // 展开后的内容区限高滚动：与 `ReasoningContent` / `StreamingInputBlock` 同一套贴底
  // （新工具卡从底部冒出来时自动跟到底；用户上滚即停跟，滚回底部恢复）
  const { scrollRef, contentRef, scrollToBottom, stopScroll } = useStickToBottom({
    initial: 'instant'
  })

  /**
   * 组内滚动的**位置感**（用户反馈：16rem 的小框里内容一多，只能「摸黑」往下滚）。
   *
   * 三件事一起成立才有用：
    * - 滚动条保留，让内容区有明确的滚动位置反馈；
   * - 上 / 下边缘在「那一侧还有内容」时渐隐；
   * - 右侧中部给一组**上下步进钮**（视觉参考数字输入框右侧的自绘步进：两颗 `flex-1`
   *   的 Chevron 叠在一列里），上 = 到顶、下 = 到底，到边界就按死。
   *
   * 边缘状态自己量（`scrollTop` / `scrollHeight`），不依赖本轮是否还在流式 ——
   * 已结束的组同样需要知道「上面还有多少」。ResizeObserver 盯 scroller 与内容两层：
   * 后者长高时（流式新卡冒出来）滚动事件不一定触发，边缘提示会滞后。
   */
  const [edges, setEdges] = useState({ top: true, bottom: true })
  const syncEdges = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const top = el.scrollTop <= 1
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 1
    setEdges((prev) =>
      prev.top === top && prev.bottom === bottom ? prev : { top, bottom }
    )
  }, [scrollRef])
  useEffect(() => {
    if (!open) return
    const el = scrollRef.current
    if (!el) return
    syncEdges()
    const ro = new ResizeObserver(syncEdges)
    ro.observe(el)
    if (contentRef.current) ro.observe(contentRef.current)
    return () => ro.disconnect()
  }, [open, syncEdges, scrollRef, contentRef])

  /**
   * 回顶部：先 `stopScroll()` 掐掉贴底跟随 —— 组还在跑时，只把 `scrollTop` 改成 0 的话，
   * 下一批新卡片一到库又会把我们拉回底部，看起来像「点了没反应」。
   */
  const scrollToTop = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    stopScroll()
    el.scrollTo({ top: 0, behavior: 'smooth' })
  }, [scrollRef, stopScroll])

  const showPreview = !!preview && !open
  const resolvedToolIcon = useToolHeadIcon(tool?.toolName ?? '', tool?.acpKind, tool?.toolIcon)
  const ToolIcon = !turnDone && tool && resolvedToolIcon
  // 工具之间等待下一步时保持展开态标题稳定，审批期间始终显示等待提示。
  const working = live && open && !awaiting
  // 组内步骤的失败由对应工具卡单独标红，不提升为整个分组的错误状态。
  const status = awaiting ? 'pending' : active || working ? 'running' : undefined
  const labelText = working ? tr('正在工作…') : label
  const contentTrigger = (
    <TraceCollapsibleTrigger>
      <TraceLine status={status}>
        {!working && (!thinking || status) && (
          <TraceIcon>
            {status === 'pending' ? <Clock /> : thinking ? <WorkingOrb />
              : ToolIcon ? <ToolIcon /> : status === 'running' ? (
                <Loader className="motion-reduce:[animation-duration:6s]" />
              ) : <CircleCheck />}
          </TraceIcon>
        )}
        <TraceTitle className={cn(showPreview && 'shrink-0')}>
          {labelText}
        </TraceTitle>
        {stepCount > 0 && !showPreview && <TraceDescription>{tr('{count} 个步骤', { count: stepCount })}</TraceDescription>}
        {open && failedCount > 0 && <TraceDescription className="text-destructive">{tr('{count} 项失败', { count: failedCount })}</TraceDescription>}
        {showPreview ? (
          active ? (
            <TraceDescription className="flex min-w-0 flex-1 overflow-hidden">
              <ReasoningPreview text={preview.text} lineKey={preview.lineKey} />
            </TraceDescription>
          ) : (
            <TraceDescription className="min-w-0 flex-1 truncate">
              {preview.text}
            </TraceDescription>
          )
        ) : null}
        {/*
          停止按钮要落在展开 / 折叠箭头的左侧，但触发器本身是 <button>：
          嵌真 <button> 是非法 HTML，故用 span[role=button] + 拦冒泡 / 阻止默认行为，
          既保持与折叠箭头相邻的顺序，又不会点停止时把分组开合一次。
        */}
        {onStop && !open ? (
          <Tooltip delayDuration={100}>
            <TooltipTrigger asChild>
              <span
                role="button"
                tabIndex={0}
                aria-label={tr('停止')}
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon-xs' }), 'size-5 shrink-0')}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  onStop()
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  event.stopPropagation()
                  onStop()
                }}
              >
                <Square className="size-3 text-destructive" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{tr('停止')}</TooltipContent>
          </Tooltip>
        ) : null}
      </TraceLine>
    </TraceCollapsibleTrigger>
  )

  return (
    <Trace>
      <TraceCollapsible
        open={open}
        onOpenChange={(next) => {
          conversation?.holdScroll()
          setOpen(next)
        }}
        className="w-full"
      >
        <div className="flex w-fit max-w-full min-w-0 items-center">
          {contentTrigger}
        </div>
        <TraceCollapsibleContent keepMounted>
          <div className="relative">
            <AutoHideScrollbar
              ref={scrollRef}
              onScroll={syncEdges}
              className="max-h-64 overflow-y-auto pr-10"
              style={{ overflowAnchor: 'none' }}
            >
              <Trace ref={contentRef}>{children}</Trace>
            </AutoHideScrollbar>
            {/* 上 / 下渐隐：那一侧还有内容时给一道 20px 的渐变，滚到头就消失。
                `pointer-events-none`：纯视觉提示，不能挡卡片点击与文字拖选。 */}
            {!edges.top ? (
              <div className="pointer-events-none absolute inset-x-0 top-0 h-5 bg-gradient-to-b from-background to-transparent" />
            ) : null}
            {!edges.bottom ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-background to-transparent" />
            ) : null}
            {/* 滚动步进 pill：右侧中部、上下两颗（视觉参考数字输入框右侧的自绘步进钮 ——
                两颗 `flex-1` 的 Chevron 叠在一列里，hover 才有底色，到边界就按死）。
                 只有内容真的溢出时才整组出现（`top && bottom` = 没得滚）。由 scroller 的
                 `pr-10` 为 pill 留位；容器垫一层半透明底 + 细描边 ——
                它浮在工具卡上面，纯图标压在深色卡片上会糊掉。 */}
            {!(edges.top && edges.bottom) ? (
              <span className="absolute right-3 top-1/2 z-10 flex h-12 w-5 -translate-y-1/2 flex-col overflow-hidden rounded-md bg-background/80 shadow-sm ring-1 ring-border/60 backdrop-blur-sm">
                <button
                  type="button"
                  aria-label={tr('滚动到顶部')}
                  title={tr('滚动到顶部')}
                  disabled={edges.top}
                  onClick={scrollToTop}
                  className="flex flex-1 items-center justify-center text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronUp className="size-3" strokeWidth={2.5} />
                </button>
                <button
                  type="button"
                  aria-label={tr('滚动到底部')}
                  title={tr('滚动到底部')}
                  disabled={edges.bottom}
                  onClick={() => void scrollToBottom('smooth')}
                  className="flex flex-1 items-center justify-center text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                >
                  <ChevronDown className="size-3" strokeWidth={2.5} />
                </button>
              </span>
            ) : null}
          </div>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
