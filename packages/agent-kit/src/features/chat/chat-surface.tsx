"use client";

/**
 * 会话主界面（消息列表 + 输入框 + 落底指示器）—— 主会话与容器工作台**共用的一份**。
 *
 * ## 为什么要这一个文件
 *
 * 两处会话视图本来各写一份消息流 + 输入框：
 * - 主会话 `ChatPanel`（对话视图）—— 数据来自 `useAgentApp`；
 * - 容器工作台 `flow/node-workbench.tsx`（流程节点）—— 数据来自 `useNodeWorkbench`。
 *
 * 两边的**观感必须一致**（注释里明写了「否则两边会各自漂移」），但那时只有「零件」共用
 * （`MessageParts` / `ThinkingRow` / `MessageActionRow` / `Composer`），**外层结构**仍是两份手写
 * JSX：滚动容器、对齐壳、落底钮、消息循环、零 part 分支、空态各写一遍。改一处漏一处就漂。
 * 这里把外层结构也收进来，数据与两侧特有的部分走 props。
 *
 * ## 刻意留在调用方的东西（语义不同，不该共用）
 *
 * - 顶栏 / 右侧面板（终端、文件、git）：工作台那边标签只有两个，主会话三个；
 * - 输入框两侧的 pill：主会话是「工作区 + 权限 / 后端模型」，工作台是「权限 / 容器模型」；
 * - 输入框上方的卡片：主会话是「待发送队列」，工作台是「待答复权限 + 当前任务」；
 * - 待答复的权限卡走 `cover`：直接顶替输入卡片（审批期间 agent 停着，输入框无用）；
 * - 消息级操作：主会话能编辑重发 / 删除；工作台与 acp 会话的历史改不了（只留复制）。
 *
 * 它们通过 `leading` / `trailing` / `header` / `above` / `renderActions` 这几个槽位进来。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from 'react'
import { toast } from 'sonner'
import {
  ChevronLeft,
  CircleHelp,
  MessageSquare,
  RotateCw,
  Unplug
} from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { SubagentViewProvider, type OpenSubagent } from '@fizz/agent-kit/features/chat/subagent-view'
import {
  WorkspaceFileOpenerProvider,
  type WorkspaceFileOpener
} from '@fizz/agent-kit/features/files/open-file'
import { SUBAGENT_META } from '@fizz/workspace/subagent-settings'
import type { SubagentDelegation } from '@fizz/agent/types'
import { workDurationLabel } from '@fizz/agent-kit/shared/lib/turn-step'
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  useConversation
} from '@fizz/agent-kit/shared/ai-elements/conversation'
import { MessageScrollerItem } from '@fizz/ui/message-scroller'
import { Message, MessageContent } from '@fizz/ui/message'
import { Bubble, BubbleContent } from '@fizz/ui/bubble'
import { EmptyHeader, EmptyMedia, EmptyTitle } from '@fizz/ui/empty'
import { Skeleton } from '@fizz/ui/skeleton'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { isTouchOnlyInput } from '@fizz/agent-kit/shared/hooks/useVirtualKeyBar'
import { ComposerDock, collectRunningSubagents } from '@fizz/agent-kit/features/chat/ComposerDock'
import { MessageOutline } from '@fizz/agent-kit/features/chat/MessageOutline'
import { ChatFind } from '@fizz/agent-kit/features/chat/chat-find'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useConversationActivity } from '@fizz/agent-kit/shared/lib/conversation-activity'
import { Composer } from '@fizz/agent-kit/features/chat/composer'
import { AutoReadAloudStopButton } from '@fizz/agent-kit/features/chat/AutoReadAloudStopButton'
import { QuoteJumpProvider } from '@fizz/agent-kit/features/chat/quote-cards'
import { resolveQuoteRange } from '@fizz/agent-kit/shared/lib/quote-text'
import {
  QUOTE_FLASH_STEPS,
  QUOTE_FLASH_TOTAL_MS,
  quoteFlashAlphaAt,
  quoteFlashLevelOf
} from '@fizz/agent-kit/shared/lib/quote-flash'
import type { QuoteMark } from '@fizz/agent/quote-pointer'
import { MessageFoldStateProvider } from '@fizz/agent-kit/features/chat/message-fold-state'
import {
  MessageActionRow,
  MessageParts,
  ThinkingRow,
  type MessageFollowupBridge
} from '@fizz/agent-kit/features/chat/message-parts'
import { scheduleTextPause, waitingIndicatorSlot } from '@fizz/agent-kit/shared/lib/waiting-indicator'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { AgentConfirmRequest } from '@fizz/agent/types'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { recoveryStatusText } from '@fizz/agent-kit/shared/lib/stores/slices/conversation'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { shouldAutoReloadEmptyConversation } from './chat-surface-state'
import { DeferredMessage } from '@fizz/agent-kit/shared/components/DeferredMessage'
import type { MessageSearchHit } from '@fizz/agent-kit/shared/lib/message-search'
import { modelTargetLabel, type ModelTarget } from './ModelPicker'
import { MessageCheckpoint } from './MessageCheckpoint'
import { useChatStatusToasts } from './use-chat-status-toasts'

// ---------------------------------------------------------------------------
// 消息列表
// ---------------------------------------------------------------------------

/** 首屏渲染的消息条数：再往上滚一次追加一批（见 `MessageList` 里的 `visibleCount`） */
const INITIAL_VISIBLE_MESSAGES = 40
/** 每次「加载更早」追加的条数 */
const LOAD_OLDER_STEP = 40

/** 搜索挂载正文前先退出贴底，不能等 scroll 事件与 ResizeObserver 赛跑。 */
function SearchScrollGuard({ target }: { target: MessageSearchHit | null }) {
  const { holdScroll } = useConversation()
  useLayoutEffect(() => {
    if (target) holdScroll()
  }, [target, holdScroll])
  return null
}
/**
 * 引用高亮**闪两下**（包络见 `shared/lib/quote-flash.ts`）：点引用跳过去之后，不闪的话
 * 用户很容易看漏那一段（它可能就夹在两段长代码中间）。
 *
 * ⚠️ `::highlight()` 只认 `color` / `background-color` / `text-decoration` / `text-shadow`，
 * 而且**不吃 `transition` / `animation`**（Chromium 的动画支持还停在原型阶段）。所以
 * 「亮暗过渡别太生硬」写不进 CSS，只能逐帧改**颜色档位**去逼近一条缓动曲线 —— 档位
 * 样式由 `ensureQuoteFlashLadder` 现生成。
 *
 * 满档 = 稳态底色 = 各端 `styles.css` 里 `::highlight(fizz-quote)` 的 40% 主色。这条百分比
 * 与那三份样式文件同值：改一处就得四边一起改（档位表里差一档，停在亮态那一下会跳色）。
 */
const QUOTE_FLASH_STRENGTH_PERCENT = 40
/** 引用高亮在 CSS Highlight API 里的名字（样式见各端 styles.css 的 `::highlight(fizz-quote)`） */
const QUOTE_HIGHLIGHT_NAME = 'fizz-quote'
/** 渐变档位的高亮名前缀（`fizz-quote-1` … `fizz-quote-12`，由下面现生成的样式表定义） */
const QUOTE_FLASH_STEP_PREFIX = 'fizz-quote-'

/** `CSS.highlights` 的最小形状（类型库里不一定有 Highlight API 的声明） */
type HighlightRegistryLike = {
  set(name: string, highlight: Highlight): void
  delete(name: string): boolean
}

/** 正在跑的动画帧、它的代号，以及当前挂在 registry 上的档位名 */
let flashFrame = 0
let flashToken = 0
let flashName: string | null = null

function quoteHighlightRegistry(): HighlightRegistryLike | null {
  if (typeof CSS === 'undefined' || typeof Highlight === 'undefined') return null
  return (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights ?? null
}

/**
 * 档位样式表：`::highlight(fizz-quote-1…12)`，从 1/12 到满档。
 *
 * 动态生成而不是写进各端 `styles.css`：档数属于动画实现（改档数就得改样式），抄到三份
 * 样式文件里必然漂移。颜色仍然取 `var(--primary)`，所以主题切换自动跟随，与稳态那条
 * `::highlight(fizz-quote)` 同源。
 */
let flashLadderReady = false
function ensureQuoteFlashLadder(): void {
  if (flashLadderReady || typeof document === 'undefined') return
  flashLadderReady = true
  const rules = Array.from({ length: QUOTE_FLASH_STEPS }, (_, index) => {
    const percent = Math.round(((index + 1) / QUOTE_FLASH_STEPS) * QUOTE_FLASH_STRENGTH_PERCENT)
    return `::highlight(${QUOTE_FLASH_STEP_PREFIX}${index + 1}){background-color:color-mix(in oklab, var(--primary) ${percent}%, transparent)}`
  }).join('')
  const style = document.createElement('style')
  style.dataset.fizzQuoteFlash = ''
  style.textContent = rules
  document.head.append(style)
}

/** 停掉上一次闪烁并把高亮摘掉 */
function stopQuoteFlash(registry: HighlightRegistryLike): void {
  flashToken += 1
  if (flashFrame) window.cancelAnimationFrame(flashFrame)
  flashFrame = 0
  showQuoteFlashLevel(registry, null, null)
}

/**
 * 把 registry 切到某个档位（`null` = 摘掉高亮）。
 *
 * 切档前必须摘掉上一档：两个档位同时登记同一段 Range 会**叠加**，越闪越深。
 */
function showQuoteFlashLevel(
  registry: HighlightRegistryLike,
  highlight: Highlight | null,
  name: string | null
): void {
  const next = highlight ? name : null
  if (next === flashName) return
  if (flashName) registry.delete(flashName)
  if (next && highlight) registry.set(next, highlight)
  flashName = next
}

/** 强度 → 档位名：满档用稳态那条规则，0 档直接摘掉高亮 */
function quoteFlashNameFor(alpha: number): string | null {
  if (alpha >= 0.995) return QUOTE_HIGHLIGHT_NAME
  const level = quoteFlashLevelOf(alpha)
  return level > 0 ? `${QUOTE_FLASH_STEP_PREFIX}${level}` : null
}

/**
 * 把一段范围**闪烁高亮**一小会儿。
 *
 * 用 **CSS Highlight API**（`CSS.highlights`）而不是往正文里插 `<mark>`：消息正文是
 * Streamdown 渲染的，插节点会跟 React 的 diff 打架（下一帧就被抹掉，还可能把选区搞乱）。
 * 这套 API 只登记一段 Range，DOM 一个字节都不动。不支持时静默跳过（只滚动）。
 *
 * 动画靠 `requestAnimationFrame` 逐帧改档位（原因见上面 `QUOTE_FLASH_STRENGTH_PERCENT`
 * 那段注释）：两下「亮起 → 暗下去」，停在亮态一会儿，最后淡出收掉。
 */
function highlightQuote(range: Range | null): void {
  if (!range) return
  const registry = quoteHighlightRegistry()
  if (!registry) return
  ensureQuoteFlashLadder()
  stopQuoteFlash(registry)
  const token = flashToken
  const highlight = new Highlight(range)
  const started = performance.now()
  const tick = (): void => {
    if (token !== flashToken) return
    const elapsed = performance.now() - started
    if (elapsed >= QUOTE_FLASH_TOTAL_MS) {
      showQuoteFlashLevel(registry, null, null)
      flashFrame = 0
      return
    }
    showQuoteFlashLevel(registry, highlight, quoteFlashNameFor(quoteFlashAlphaAt(elapsed)))
    flashFrame = window.requestAnimationFrame(tick)
  }
  tick()
}

export interface MessageListProps {
  /** 助手等独立会话宿主提供自己的取消通道。 */
  onStopTool?: (toolCallId: string) => void
  onStopTurn?: () => void
  messages: AgentChatMessage[]
  /**
   * 这些消息属于哪条会话（`ChatPanel` 传当前那条）。
   *
   * 给「上拉刷新」用（`onRefresh` → `reloadConversation`）：多标签面板里可能同时挂着好几条
   * 会话，读「当前会话」会刷错。不传（容器工作台）就**不挂**上拉刷新 —— 那边没有「重拉这条
   * 会话」的语义。
   */
  conversationId?: string
  /** 本轮是否在跑（末条助手消息的处理、流式结束后的操作行都看它） */
  streaming: boolean
  /**
   * 正在回放现场（断线重连后服务端从帧日志头部重放这一轮）—— 只影响滚动跟随方式。
   *
   * 回放是「先把这一轮的 parts 清空、再逐帧重建」，内容高度先塌后长；这段窗口里若还
   * 用流式那套 spring 平滑跟随，用户看到的就是「消息列表像在重新加载、一直从顶部往下
   * 滚」。所以回放期间降级成**瞬时贴底**（与图片加载完成那类「没人操作却长高」同理，
   * 见 ai-elements/conversation.tsx 的 smoothResize 说明）。默认 false。
   */
  replaying?: boolean
  /**
   * 变化时**瞬时落底**：切会话 / 历史装载完成 / 自己发出新消息。
   * 用户往上翻过历史后滚动容器已退出跟随，靠「内容变高」那套贴底救不回来，必须显式落底。
   */
  resetKey: string
  /**
   * 消息列的壳类名。其中的 `max-w-*` 就是「内容右缘到面板右缘」那条空白带的宽度来源：
   * 面板够宽（≥820px）时带子宽得放得下目录那列横杠，不必给内容让位；面板一窄就靠
   * `--rail-channel` 补右内边距（见下面对 `ConversationContent` 的注释）。
   *
   * 纵向内边距压到最小（上下各 4px）：用户明确要求「下面空白太大不能接受」，
   * 而滚动容器是贴底的 —— 这里的 `pb` 会**原样变成滚到底之后那片空白的底**。
   * 代价：末条消息的操作行贴着滚动区底边，悬停显形时可能被裁剪线切到一点。
   * 不能压到 0：留一点点，至少让末条消息的按钮不正好压在边上。
   *
   * 横向务必保留移动端内边距（`px-2`，与 `ChatComposer` 的 `p-2` 对齐）：
   * 只写 `sm:px-6` 的话手机上消息会**左右贴边**（用户报过「左边没有边距」）。
   */
  contentClassName?: string
  /**
   * 消息宽度铺满 `contentClassName` 的内缘，不再按 ai-elements 的默认 `max-w-[95%]` 收一档。
   *
   * 给没有消息目录横杠（`outline === false`）的窄面板用：那种面板里内容右缘并不存在
   * 需要让位的横杠，95% 只是凭空在右边多出一条空白 —— 与下方输入框无法逐像素对齐
   * （AI 助手面板报过「消息列表左右边距大、和输入框不齐」）。有横杠时别开，那 5% 是
   * 留给横杠列的余量。
   */
  fullWidthMessages?: boolean
  /** 消息流**之前**的内容；临时状态提示统一走系统 toast，避免挤动消息。 */
  header?: ReactNode
  /**
   * 历史装载失败：给了就整块替换消息流（调用方传自己的「错误 + 重试」组件）。
   * ⚠️ 必须与 `loading` 互斥判断：装载窗口里先上骨架，别闪错误。
   */
  error?: ReactNode
  /** 历史装载中：还没有任何消息时上骨架屏（形状对齐真实消息流） */
  loading?: boolean
  /** ACP 新会话首条消息的检查 / 恢复窗口：这时不能启动空历史自动补拉。 */
  preparingSend?: boolean
  /**
   * 正在删消息（「仅本条」/「本条及其后」/ 编辑重发里的那一步）。
   *
   * 删除完成后要整体回拉历史，中途再点别的消息（编辑 / 删除 / 签出）只会让两边的回拉
   * 互相盖，所以这段窗口里**消息内容暂时不接收点击**（滚动照常）、toast 显示进度。
   * 用户报过「删的时候很慢、没有任何提示，还能继续点别的消息」。
   */
  deleting?: boolean
  /** 一条消息都没有时的内容（会包在 `ConversationEmptyState` 里） */
  emptyState?: ReactNode
  /** 提问卡的作答通道；不传 = 提问卡只读（容器工作台没有） */
  followup?: MessageFollowupBridge
  /**
   * 本会话正在等答复的审批：对应的工具卡 / 分组抬头据此显示「等待审批」。
   * 不传 = 没有审批现场（容器侧、子智能体片段）。
   */
  pendingConfirms?: AgentConfirmRequest[]
  /**
   * 消息下方的**本轮改动汇总卡**（数据见 `shared/lib/file-changes.ts`）。
   * 返回 null 则不渲染。
   *
   * ⚠️ 这里**不再有 `renderFooter`**（原先放「本轮用量」那一行）：2026-10 用户要求把
   * 用量收成一颗图标、与「复制」并排在同一行里，于是它改走 `renderActions` 的
   * `usageSlot`（见 `MessageActionRow`）。**别再把「一行元信息」挂到正文下方** ——
   * 那种行比正文还宽，每条消息下面挂一条会把列表压得很碎，用户已明确不接受；
   * **卡片形态**的汇总（有边框、可折叠、只在有内容时出现）不受此限。
   */
  renderArtifacts?: (message: AgentChatMessage) => ReactNode
  /**
   * 消息条底部的操作行。返回 null 则不渲染。
   * ⚠️ 「流式输出的最后一条助手消息」这条规则由本组件统一挡掉，调用方不必自己判 ——
   * 内容还在长时复制到的是半截文本、删除也容易点错时机。
   *
   * ⚠️ 但**该条上这个回调仍会被调用一次**：返回的节点会被渲染进一个不可见、不可交互的
   * 壳里**占位**（理由见下面那段注释）。所以实现里不要带副作用，也不要假设「被调用 =
   * 用户能点到」。
   */
  renderActions?: (args: MessageActionArgs) => ReactNode
  /**
   * 消息目录：右侧「拉线」时间轴，用户消息各占线上的一个点，指针移到点上跳转。
   * 桌面与窄屏共用同一形态（见 `MessageOutline`）。
   */
  outline?: boolean
  /**
   * 模型请求正在重试：把「第 N 次重试」这条**单条**提示渲染在「正在思考…」的位置。
   * `attempt` 变化时整条重建，重放一遍入场动画；屏幕上始终只有一条。
   * 带 `resume` 时是断点续跑（内容保留、接着失败那一步），文案也会区分。
   */
  retryNotice?: RetryNoticeView | null
  /**
   * 连接断了但服务端那轮还在跑：正在自动重接（第几次）。渲染在「正在思考…」的位置 ——
   * 用户看到的是「没新内容是因为连接断了」，而不是「卡住了」。与 `retryNotice` 同位，
   * 两者同时出现时优先显示重连（连接不通时重试提示没有意义）。
   */
  reconnectNotice?: { attempt: number } | null
  /** 系统重连 toast 的快捷操作；消息底部仍保留连接状态，关闭 toast 不会丢失状态。 */
  onReconnect?: (conversationId: string) => void | Promise<unknown>
  /** 本面板是否当前可见：非活动标签（hidden）不显示全局状态 toast，切走时自动关掉自己那条 */
  statusToastsActive?: boolean
  /**
   * 正在编辑重发的那条消息（null = 不在编辑）。该条消息加描边压暗，输入框上方同时显示
   * 「编辑消息」条 —— 两处一起才是完整标识：条上写着原文，消息上是它在哪。
   */
  editingMessageId?: string | null
  /**
   * 「继续」：撞上步数上限的那条助手消息底部有颗按钮，点它发一条新消息把任务续下去。
   * 不传 = 只显示提示、不给按钮（容器工作台没有「发消息」的语义）。
   */
  onContinueMessage?: (message: AgentChatMessage) => void
  /**
   * 把「跳到引用并高亮」这个动作交给外层。
   *
   * 输入框是 `ChatSurface` 渲染的（不在本组件里），而跳转要用本组件的 `panelRef` /
   * 窗口化的 `visibleCount`，所以由这里登记、外层转交（见 `ChatSurface` 的
   * `quoteJumpRef`）。
   */
  quoteJumpRef?: RefObject<((mark: QuoteMark) => void) | null>
}

/** `MessageList` 里 `renderActions` 的参数 */
export interface MessageActionArgs {
  message: AgentChatMessage
  /** 这条消息所属会话；自动朗读按会话独立，按钮只用本会话的状态 */
  conversationId?: string
  /** 该条在消息列表中的下标 */
  index: number
  /** 消息总条数（`deleteCount` 由此算出：含本条在内会被一起删掉的条数） */
  total: number
  /**
   * 把**上一条用户消息**滚进视野（助手消息才有；用户消息 / 前面没有用户消息时不传）。
   *
   * 由 `MessageList` 现算：它拿着滚动容器与被窗口裁掉的历史，点下去会先展开再滚，
   * 宿主不用自己找 DOM。语义是**只导航**，不删消息、不改历史。
   */
  onBackToPreviousUser?: () => void
}

/**
 * 消息列表：贴底滚动容器 + 消息循环 + 「回到底部」指示器。
 *
 * 滚动位置由 `Conversation` 显式管理（库内部 `use-stick-to-bottom`），本组件只在
 * `resetKey` 变化时让它瞬时落底；其余的跟随 / 停跟交给库。
 */
export function MessageList({
  onStopTool,
  onStopTurn,
  messages,
  conversationId,
  streaming,
  replaying = false,
  resetKey,
  // 顶部留白与输入区到底边的留白对齐：ChatComposer 的壳是 p-2 + sm:pb-4（8 / 16px）
  contentClassName = 'mx-auto w-full p-2 sm:px-6 sm:pt-4 max-w-3xl',
  fullWidthMessages = false,
  header,
  error,
  loading = false,
  preparingSend = false,
  deleting = false,
  emptyState,
  followup,
  pendingConfirms,
  renderArtifacts,
  renderActions,
  outline = false,
  editingMessageId = null,
  retryNotice = null,
  reconnectNotice = null,
  onReconnect,
  statusToastsActive = true,
  onContinueMessage,
  quoteJumpRef
}: MessageListProps) {
  const tr = useT()
  const models = useAgentStore((s) => s.models)
  const acpAgents = useAgentStore((s) => s.acpAgents)
  const targetLabel = (target: ModelTarget) => {
    const label = modelTargetLabel(models, acpAgents, target, true)
    // 外部模型清单可能尚未加载，仍显示这条消息实际记录的模型。
    if (target.backend === 'acp' && target.modelId) {
      const agent = acpAgents.find((a) => a.id === target.configId)
      if (agent && !agent.models?.some((m) => m.value === target.modelId)) return `${agent.name} · ${target.modelId}`
    }
    return label ?? target.modelId ?? target.configId ?? (target.backend === 'acp' ? 'ACP' : tr('内置 Agent'))
  }
  /**
   * 重拉这条会话（与标签右键的「刷新」同一个 action）。
   *
   * 触发路径：最新错误旁 / 空态里的「重新加载会话」，以及空态出现时的**自动补拉**
   * （一条消息都没有常常是历史没拉回来；自动拉一次能救回来就别先让用户自己点）。
   * 自动那一趟静默成功，不从 toast 里冒出来。
   */
  const recoveryPhase = useAgentStore((s) => conversationId ? s.slices[conversationId]?.recoveryPhase ?? null : null)
  const recoveryError = useAgentStore((s) => conversationId ? s.slices[conversationId]?.error ?? null : null)
  const historyStart = useAgentStore((s) => conversationId ? s.slices[conversationId]?.historyStart ?? 0 : 0)
  const historyLoadingOlder = useAgentStore((s) => conversationId ? s.slices[conversationId]?.historyLoadingOlder ?? false : false)
  const reloading = !!recoveryPhase
  // 删除后的回拉可能同时处于恢复阶段，只更新同一条进度，避免浮层重复。
  const progressText = deleting
    ? tr('正在删除消息…')
    : reloading
      ? tr(recoveryStatusText(recoveryPhase))
      : loading
        ? tr('正在同步聊天记录…')
        : null
  useChatStatusToasts({
    conversationId,
    progressText,
    reconnectAttempt: reconnectNotice?.attempt ?? null,
    onReconnect,
    active: statusToastsActive,
  })
  const reloadPending = useRef(false)
  const refreshConversation = useCallback(
    async (silent = false) => {
      if (!conversationId || reloadPending.current) return
      if (useAgentStore.getState().slices[conversationId]?.recoveryPhase) return
      // 本入口在生成期间禁用，避免用户把恢复现场误当成重试生成。
      if (streaming) {
        if (!silent) toast(tr('这一轮还在生成，先停止再重新加载'))
        return
      }
      reloadPending.current = true
      try {
        const ok = await useAgentStore.getState().reloadConversation(conversationId)
        if (ok && !silent) toast.success(tr('已重新加载会话'))
        else if (!ok && !silent) toast.error(tr('重新加载会话失败：{error}', {
          error: useAgentStore.getState().slices[conversationId]?.error ?? tr('未知错误')
        }))
      } catch (err) {
        if (!silent) toast.error(tr('重新加载会话失败：{error}', {
          error: err instanceof Error ? err.message : String(err)
        }))
      } finally {
        reloadPending.current = false
      }
    },
    [conversationId, streaming, tr]
  )
  /**
   * 消息区根节点，给右侧「消息目录」定位用。
   *
   * 刻意不用 `document.getElementById`：桌面端能同时挂多个会话面板，同一个会话在两个
   * 分屏里打开时全局 id 会撞，拿到的可能是另一个面板里的节点。所以在本面板内按
   * `data-message-id` 找。
   */
  const panelRef = useRef<HTMLDivElement>(null)
  const [jumpTarget, setJumpTarget] = useState<{ id: string; quote?: QuoteMark } | null>(null)
  const [searchTarget, setSearchTarget] = useState<MessageSearchHit | null>(null)
  const searchLoadingRef = useRef<string | null>(null)
  const searchEnabledRef = useRef(false)

  /**
   * 只渲染已下载窗口中的最近消息；窗口用完后再从服务端取上一页，不预先下载整段历史。
   *
   * 切换会话要复位 —— 否则在一条长会话里展开到 200 条，切去另一条也直接渲染 200 条。
   */
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_MESSAGES)
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_MESSAGES)
    setJumpTarget(null)
    setSearchTarget(null)
  }, [conversationId])

  const baseMessages = messages
  /** 还没渲染出来的更早消息条数（0 = 全部已渲染） */
  const hiddenCount = Math.max(0, baseMessages.length - visibleCount)
  const canLoadOlder = historyStart > 0
  const visibleMessages = hiddenCount > 0 ? baseMessages.slice(hiddenCount) : baseMessages
  const displayMessages = visibleMessages
  /** 渲染条数（用于「流式末条」的判断） */
  const total = displayMessages.length
  /**
   * 完整消息条数（含被窗口裁掉的）。`renderActions` / `MessageParts` 的 `index` 与 `total`
   * 必须是**完整列表**口径 —— 删除「本条及其后」的条数靠 `total - index` 算，按窗口算会少删。
   */
  const fullTotal = baseMessages.length

  /**
   * 这条**助手**消息对应的上一条用户消息 id。
   *
   * 相邻一条通常就是用户消息；中间可能夹着插话 / 补答等多条用户消息，往回找最近一条
   * 才算「这一轮问的是什么」。找不到（历史窗口正好从一条助手消息开始）就返回 `undefined`
   * —— 那个 id 在本地没有，按钮点了也滚不过去，不如不摆。
   */
  const previousUserMessageId = (index: number): string | undefined => {
    for (let i = index - 1; i >= 0; i -= 1) {
      const candidate = baseMessages[i]
      if (candidate?.role === 'user') return candidate.id
    }
    return undefined
  }

  /**
   * 空态自动补拉：本屏已经绑了会话、又没在装载 / 生成 / 重放 / 删除 / 报错，却一条消息
   * 都没有 —— 大概率是历史没拉回来。每个会话只自动试一次，静默进行；拉回来仍是空
   * （本来就没有 / 确实失败）再露出手动按钮，不反复请求。
   *
   * 服务端还在跑时，空列表可能只是恢复未结束，不额外触发空态补拉。
   * 显式恢复已统一为「快照合并 + 复用直播订阅」，不会覆盖正在输出的助手消息。
   */
  const activity = useConversationActivity(conversationId ?? null)
  const [autoReloadedFor, setAutoReloadedFor] = useState<string | null>(null)
  useEffect(() => {
    setAutoReloadedFor(null)
  }, [conversationId])
  useEffect(() => {
    if (!shouldAutoReloadEmptyConversation({
      conversationId,
      activityRunning: activity.running,
      total,
      loading,
      reloading,
      streaming,
      replaying,
      deleting,
      hasError: !!error,
      preparingSend,
      autoReloadedFor,
    })) return
    if (!conversationId) return
    setAutoReloadedFor(conversationId)
    void refreshConversation(true)
  }, [
    conversationId,
    activity.running,
    total,
    loading,
    reloading,
    streaming,
    replaying,
    deleting,
    error,
    preparingSend,
    autoReloadedFor,
    refreshConversation
  ])

  /**
   * 展开更早一批。展开前记下滚动容器的高度与位置，layout effect 里把差值补回 `scrollTop`
   * —— 否则新内容插在可视区上方，用户正看着的那条会被顶走。
   */
  const anchorRef = useRef<{ height: number; top: number } | null>(null)
  const panelConversationId = useRef(conversationId)
  panelConversationId.current = conversationId
  const loadOlder = useCallback(() => {
    if (visibleCount < baseMessages.length) {
      const el = panelRef.current?.querySelector<HTMLElement>('[data-message-scroll]')
      if (el) anchorRef.current = { height: el.scrollHeight, top: el.scrollTop }
      setVisibleCount(Math.min(baseMessages.length, visibleCount + LOAD_OLDER_STEP))
      return
    }
    if (!conversationId || !canLoadOlder || historyLoadingOlder) return
    const el = panelRef.current?.querySelector<HTMLElement>('[data-message-scroll]')
    if (el) anchorRef.current = { height: el.scrollHeight, top: el.scrollTop }
    void useAgentStore.getState().loadOlderMessages(conversationId).then((count) => {
      if (count && panelConversationId.current === conversationId)
        setVisibleCount((value) => value + count)
      else anchorRef.current = null
    })
  }, [baseMessages.length, canLoadOlder, conversationId, historyLoadingOlder, visibleCount])

  useLayoutEffect(() => {
    const anchor = anchorRef.current
    anchorRef.current = null
    if (!anchor) return
    const el = panelRef.current?.querySelector<HTMLElement>('[data-message-scroll]')
    if (!el) return
    el.scrollTop = anchor.top + (el.scrollHeight - anchor.height)
  }, [visibleCount])

  /** 顶部哨兵进入可视区（滚到顶 / 触屏下拉）就自动再展开一批 */
  const olderSentinelRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const node = olderSentinelRef.current
    if (!node || (hiddenCount === 0 && !canLoadOlder)) return
    const root = panelRef.current?.querySelector<HTMLElement>('[data-message-scroll]') ?? null
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadOlder()
      },
      // 提前一屏预取，滚到顶不会先看见「加载中」再等
      { root, rootMargin: '240px 0px 0px 0px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [canLoadOlder, hiddenCount, loadOlder])

  /** 只展开到目标所在的一批；离屏正文仍不实例化。 */
  const jumpToMessage = useCallback(
    (messageId: string): void => {
      const index = messages.findIndex((message) => message.id === messageId)
      if (index < 0) return
      setVisibleCount((current) => Math.max(current, baseMessages.length - index + LOAD_OLDER_STEP))
      setJumpTarget({ id: messageId })
    },
    [messages, baseMessages.length]
  )

  // 回查可命中尚未加载的历史。只补到目标所在页，切换会话或发起另一次跳转时停止。
  const sourceJump = useRef(0)
  useEffect(() => () => { sourceJump.current++ }, [conversationId])
  const revealSource = async (id: string) => {
    const generation = ++sourceJump.current
    if (messages.some(message => message.id === id)) return jumpToMessage(id)
    if (!conversationId) return
    try {
      while (generation === sourceJump.current && panelConversationId.current === conversationId) {
        const state = useAgentStore.getState()
        const slice = state.slices[conversationId]
        if (!slice) return
        const index = slice.messages.findIndex(message => message.id === id)
        if (index >= 0) {
          anchorRef.current = null
          setVisibleCount(current => Math.max(current, slice.messages.length - index + LOAD_OLDER_STEP))
          setJumpTarget({ id })
          return
        }
        if (!slice.historyStart || !(await state.loadOlderMessages(conversationId))) break
        if ((useAgentStore.getState().slices[conversationId]?.historyStart ?? 0) >= slice.historyStart) break
      }
      if (generation === sourceJump.current) toast.error(tr('无法定位原始消息'))
    } catch {
      if (generation === sourceJump.current) toast.error(tr('无法定位原始消息'))
    }
  }

  /** 搜索只负责挂载目标，精确滚动交给 ChatFind；不复用会滚到消息顶部的 jumpToMessage。 */
  const revealSearchMatch = useCallback((hit: MessageSearchHit | null): void => {
    if (hit) {
      const index = messages.findIndex(message => message.id === hit.messageId)
      if (index < 0) return
      anchorRef.current = null
      setVisibleCount(current => Math.max(current, baseMessages.length - index + LOAD_OLDER_STEP))
    }
    setJumpTarget(null)
    setSearchTarget(hit)
  }, [messages, baseMessages.length])

  /**
   * 跳到一条**引用**：展开被裁掉的历史 → 滚到源消息 → 把被引用的那段高亮一小会儿。
   *
   * 和「消息目录」同一个套路（`visibleCount` 先放开一帧再找 DOM），区别只在落点是一个
   * 文本范围而不是消息顶部：`resolveQuoteRange` 按引用里记的偏移 / 上下文在**渲染后正文**
   * 里还原（见 `shared/lib/quote-text.ts`）。
   *
   * 范围找不回来（消息被编辑过 / 那段在收起的工具卡里）时只滚到消息 —— 用户至少知道
   * 「引用的是哪一条」，不至于点了没反应。
   */
  const revealQuote = useCallback(
    (mark: QuoteMark): void => {
      const index = messages.findIndex((message) => message.id === mark.messageId)
      if (index < 0) return
      setVisibleCount((current) => Math.max(current, baseMessages.length - index + LOAD_OLDER_STEP))
      setJumpTarget({ id: mark.messageId, quote: mark })
    },
    [messages, baseMessages.length]
  )

  useLayoutEffect(() => {
    if (!jumpTarget) return
    const anchor = panelRef.current?.querySelector<HTMLElement>(`[data-message-anchor="${CSS.escape(jumpTarget.id)}"]`)
    if (!anchor) return
    // 目标通过 eager 在本次提交中挂载，不能赌 rAF 会等待另一次 React 提交。
    const root = anchor.querySelector<HTMLElement>('[data-quote-root]')
    const range = jumpTarget.quote && root ? resolveQuoteRange(root, jumpTarget.quote) : null
    if (jumpTarget.quote) highlightQuote(range)
    const target = range?.startContainer.parentElement ?? anchor
    target.scrollIntoView({ behavior: 'instant', block: jumpTarget.quote ? 'center' : 'start' })
    // 再滚一次以吸收附近懒挂载产生的高度修正。
    const frame = requestAnimationFrame(() => target.scrollIntoView({ behavior: 'instant', block: jumpTarget.quote ? 'center' : 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [jumpTarget])

  /** 输入框里的引用 chip 要跳转：把本栏的 `revealQuote` 交给 `ChatSurface`（它渲染输入框） */
  useEffect(() => {
    const ref = quoteJumpRef
    if (!ref) return
    ref.current = revealQuote
    return () => {
      if (ref.current === revealQuote) ref.current = null
    }
  }, [quoteJumpRef, revealQuote])

  return (
    // `QuoteJumpProvider`：消息里的引用卡片（`quote-card`）要「点一下跳回去」，
    // 它埋在 Streamdown 渲染的正文里，逐层传回调不现实 —— 走一层 context。
    <QuoteJumpProvider value={revealQuote}>
    {/*
      relative 只包住消息区（不含下方输入框）：「消息目录」的竖条相对它垂直居中。
      `@container`：给下面的「窄面板让出竖线通道」用容器查询（判的是**面板**宽度，
      不是视口宽度 —— 侧栏、右侧分栏都会挤面板，而视口可能还很宽）。
    */}
    <div
      ref={panelRef}
      aria-busy={deleting || reloading || loading || undefined}
      className="@container relative flex min-h-0 flex-1 flex-col"
    >
      <Conversation
        className="min-h-0 flex-1"
        resetKey={resetKey}
        /*
         * 只有「本轮正在流式输出」才用平滑跟随（消息向上流动的观感）；
         * 其余内容长高（图片加载完成、历史刷新…）一律瞬时贴底，不要自己滚。
         *
         * ⚠️ `replaying` 必须一起判：断线重连的回放窗口里 `streaming` 也是 true，
         * 但那是「清空后逐帧重建」，内容先塌后长 —— 用 spring 跟随就是一段「列表像在
         * 重新加载、从顶部往下滚」的动画（用户实测反馈过）。回放期间瞬时贴底，
         * 视角一直落在底部，等 `replay-end` 之后再恢复流式的平滑跟随。
         *
         * ⚠️ `loading` 一起判：刷新 / 切会话的装载窗口里 slice 可能已经带着上一轮的
         * `streaming`（刷新时那轮还在生成），骨架换成整份历史那一下高度暴增，用 spring
         * 就是「从顶部平滑滚到底部」。另外 `Conversation` 自己还有一段装载期窗口兜底
         * （见那边的 `settling`），两条一起才盖得住分阶段长高。
         */
        smoothResize={streaming && !replaying && !loading}
      >
        <SearchScrollGuard target={searchTarget} />
        {/* 面板一窄，目录那列横杠就贴着面板右缘，而**用户消息是右对齐的**（ai-elements 的
            `ml-auto`）、操作行也靠在消息右缘 —— 不让开位置，横杠正好压在用户消息下面那排
            按钮（删除）上，点不动（手机上必现）。所以窄面板要给内容补右内边距：
            `--rail-channel` = 横杠通道 + 列宽 + 缝，与横杠自己的落点**同源**（都由
            `styles.css` 的 `--rail-inset` 推导）—— 不再各写一个魔数靠注释互指。
            用**容器查询**而不是 `md:` 视口断点：挤压来自面板宽度（侧栏 / 右侧分栏都会挤），
            跟视口多宽没关系；阈值 820px 取自「内容右内边距自然值 ≥ 通道」的临界点
            （面板 ≥ 820 时居中留白已经够宽，横杠根本够不着内容）。 */}
        <ConversationContent
          className={cn(
            contentClassName,
            outline && '@max-[820px]:pr-[var(--rail-channel)]',
            // 删除窗口里整块内容压暗 + 不收点击：鼠标滚轮落在滚动容器上，滚动不受影响，
            // 但消息上的操作行（编辑 / 删除 / 签出）与正文链接都点不到
            deleting && 'pointer-events-none opacity-50 transition-opacity'
          )}
        >
          {!reloading && recoveryError && total > 0 && (
            <div role="alert" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span className="min-w-0 break-words">{tr('重新加载会话失败：{error}', { error: recoveryError })}</span>
              <Button size="sm" variant="ghost" disabled={streaming} onClick={() => void refreshConversation()}>
                <RotateCw aria-hidden="true" className="size-3.5" />
                {tr('重试')}
              </Button>
            </div>
          )}
          {header}
          {error ? (
            error
          ) : loading && total === 0 ? (
            // 切会话 / 刷新后的历史装载窗口：消息气泡骨架
            <div className="flex flex-col gap-6" aria-busy="true" aria-hidden="true">
              {/* 消息区本身可能透出壁纸（主题背景遮罩），骨架再用 `bg-muted` 会跟底色糊在一起。
                  这里统一加深一档，保证透明背景下也能看见加载中的形状。 */}
              <Skeleton className="h-4 w-1/3 self-end bg-foreground/10" />
              {/* `max-w-full` 挂在**外层**：`self-start` 的 flex 子项按 max-content 收缩，
                  子元素的 `max-w-full` 不参与它的内在宽度计算 —— 窄屏上 26rem 会顶出
                  容器、让消息区横向可拖（并连带禁用侧栏滑动，见 `use-sidebar-swipe.ts`）。 */}
              <div className="flex w-full max-w-[26rem] min-w-0 flex-col gap-2 self-start">
                <Skeleton className="h-4 w-[26rem] max-w-full bg-foreground/10" />
                <Skeleton className="h-4 w-[20rem] max-w-full bg-foreground/10" />
              </div>
              <Skeleton className="h-4 w-1/4 self-end bg-foreground/10" />
              <div className="flex w-full max-w-[26rem] min-w-0 flex-col gap-2 self-start">
                <Skeleton className="h-4 w-[22rem] max-w-full bg-foreground/10" />
              </div>
            </div>
          ) : total === 0 ? (
            <ConversationEmptyState>
              {emptyState ?? <DefaultEmptyState />}
              {/*
                会话存在却一条消息都没有：多半是历史没拉回来（ACP 回放没起来 / 刷新正好
                撞上装载窗口）。空态本身看不出「是本来就没有，还是加载失败」，这里给一个
                显式出口，别让人以为会话被清空了。生成中不给 —— 那会和流式现场抢历史。
              */}
              {conversationId && !streaming && autoReloadedFor === conversationId ? (
                <div className="flex flex-col items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    {tr('历史消息没有显示？')}
                  </span>
                  <button
                    type="button"
                    disabled={reloading}
                    onClick={() => void refreshConversation()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border/60 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground disabled:cursor-default disabled:opacity-60"
                  >
                    <RotateCw className="size-3.5" />
                    {tr('重新加载会话')}
                  </button>
                </div>
              ) : null}
            </ConversationEmptyState>
          ) : (
            <>
              {/* 顶部哨兵：还有更早的消息没渲染时挂在这里，滚到顶自动再展开一批 */}
              {(hiddenCount > 0 || canLoadOlder) && (
                <div ref={olderSentinelRef} className="flex justify-center pb-3">
                  <button
                    type="button"
                    onClick={loadOlder}
                    disabled={historyLoadingOlder}
                    className="rounded-full border border-border/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground"
                  >
                    {historyLoadingOlder
                      ? tr('正在加载更早的消息…')
                      : tr('加载更早的消息（还有 {count} 条）', { count: hiddenCount + historyStart })}
                  </button>
                </div>
              )}
              {displayMessages.map((message, index) => {
                return <DeferredMessage key={message.id} id={message.id}
                  eager={message.id === jumpTarget?.id || message.id === searchTarget?.messageId || index >= total - 2}>
                  {() => {
                const isStreamingLast = streaming && index === total - 1
                /** 完整列表里的下标（窗口裁掉了更早的那些，见 `fullTotal`） */
                const fullIndex = hiddenCount + index
                /** 正在编辑重发的那条：描边 + 压暗，和输入框上方的「编辑消息」条是一对标识 */
                const isEditing = !!editingMessageId && message.id === editingMessageId
                /**
                 * 助手消息的服务端 id / createdAt 可能在收尾回填时变化；本轮前面的 user id
                 * 是发送请求时就确定并由服务端复用的，所以用它作为折叠状态的逻辑作用域。
                 * 窗口从助手消息开始时才退回 createdAt，避免把相邻轮次混在一起。
                 */
                const previousMessage = baseMessages[fullIndex - 1]
                const target = message.agentTarget
                let switchedFrom: string | undefined
                if (message.role === 'assistant' && target) {
                  for (let i = fullIndex - 1; i >= 0; i--) {
                    const prior = baseMessages[i]
                    if (prior.role !== 'assistant') continue
                    const from = prior.agentTarget
                    if (from && (from.backend !== target.backend || (target.backend === 'acp' && from.configId !== target.configId))) {
                      switchedFrom = targetLabel(from)
                    }
                    break
                  }
                }
                const foldStatePrefix =
                  message.role === 'assistant'
                    ? `turn:${previousMessage?.role === 'user' ? previousMessage.id : message.createdAt}`
                    : undefined
                const previousUserId =
                  message.role === 'assistant' ? previousUserMessageId(fullIndex) : undefined
                const actions =
                  renderActions?.({
                    message,
                    conversationId,
                    index: fullIndex,
                    total: fullTotal,
                    ...(previousUserId
                      ? { onBackToPreviousUser: () => jumpToMessage(previousUserId) }
                      : {})
                  }) ?? null
                /*
                 * 流式末条**不渲染操作行**（连占位也不）—— 用户明确要求「不要占位」。
                 *
                 * 代价（已知并接受）：操作行是「结束那一帧」才出现的，而滚动是贴底的 ——
                 * 正文的位置只由它下面的内容决定，所以结束那一帧这一行凭空多出的高度
                 * （~28px，加上 `Message` 的 `gap-2` 约 36px）会把正文顶上去一小截。
                 * 这就是最早那个「会话结束后消息列表会跳一下」的成因；用户在看到
                 * 「占位导致底部空白太大」之后，明确选择用「跳一下」换「不留空白」。
                 * ⚠️ 若哪天要把它改回去，做法是：流式末条把**真行**渲染进
                 * `invisible` + `pointer-events-none` 的壳里（`visibility: hidden`，
                 * 不能只用 `opacity-0` —— 挡不住行自己的 `md:group-hover:opacity-100`）。
                 */
                const showActions = !isStreamingLast
                return (
                  <MessageScrollerItem
                    messageId={message.id}
                    data-role={message.role}
                    className="mb-6 scroll-mt-6 [content-visibility:visible]"
                  >
                    <Message
                      align={message.role === 'user' ? 'end' : 'start'}
                      className={cn(
                        'group max-w-[95%] flex-col data-[align=end]:flex-col',
                        message.role === 'user' ? 'is-user ml-auto' : 'is-assistant',
                        fullWidthMessages && 'max-w-full',
                        outline && '@max-[820px]:max-w-full @min-[820px]:max-w-[95%]'
                      )}
                    >
                      {message.role === 'assistant' && target && (
                        <MessageCheckpoint model={targetLabel(target)} from={switchedFrom} handoff={message.handoff}
                          history={message.historyReceipt} onSource={revealSource} />
                      )}
                      <MessageContent className="gap-2 text-[0.9375rem]">
                        <ChatBody user={message.role === 'user'} editing={isEditing}>
                        {/*
                          零 part 的助手消息有两种，必须分开：
                          - **正在跑**：还没吐第一个 part，显示「正在思考…」（由下面那个状态行槽渲染）；
                          - **已经跑完却什么都没吐**（外部 ACP agent 直接 end_turn、模型返回空流…）：
                            绝不能还转圈。原来这里无条件渲染 ThinkingRow，实测「pi-acp 复用会话的
                            第二轮」整轮只有一条 finish 事件 → parts 永远为空 → 界面永久停在
                            「正在思考…」，且一条报错都没有。
                        */}
                        {message.parts.length === 0 ? (
                          /* 空 parts 且正在跑：交给下面那个「状态行槽」渲染，别在两处各放一份 */
                          streaming && isStreamingLast ? null : (
                            <div className="text-sm text-muted-foreground">{tr('（本轮没有返回内容）')}</div>
                          )
                        ) : (
                          <MessageParts
                            onStopTool={onStopTool}
                            onStopTurn={onStopTurn}
                            message={message}
                            conversationId={conversationId}
                            foldStatePrefix={foldStatePrefix}
                            index={fullIndex}
                            total={fullTotal}
                            streaming={streaming}
                            followup={followup}
                            pendingConfirms={pendingConfirms}
                            searchPartIndex={message.id === searchTarget?.messageId ? searchTarget.partIndex : undefined}
                            onReload={conversationId ? refreshConversation : undefined}
                            reloading={reloading}
                            onContinue={
                              onContinueMessage ? () => onContinueMessage(message) : undefined
                            }
                          />
                        )}
                        {/*
                          消息底部状态行（正在思考… / 第 N 次重试 / 正在重连）。

                          ⚠️ 这行是**时有时无**的：尾段一落地就补上「正在思考…」，下一个 part 一开流
                          （正文 / 思考重新开始）又撤掉。直接放进内容流里，内容高度就在流式途中反复
                          ±一行 —— 贴底时 `use-stick-to-bottom` 每变一次尺寸都要重算滚动位置，
                          眼睛看到的就是「列表被顶了一下」外加一次滚动（用户报的）。所以没什么可报
                          的时候也要占住同样的一行高度。

                          ⚠️ 但占位**不能写死像素**（原来这里是 `min-h-5`）：`h-5` 走的是
                          `--spacing × --fizz-density`，而 `text-sm` 的行高走的是 `--fizz-text-scale`。
                          内置主题几乎都让这两个倍率不相等（如 1.02× / 0.96×），于是行总比槽位高
                          1~2px —— 这一行每次出现都把内容顶一下（用户报的「顶一点点」）。
                          现在空着时渲染同一份 `ThinkingRow`（`placeholder` → `invisible`）：
                          高度由真实的一行 `text-sm` 撑出来，与有字时逐像素一致，换字号 / 密度都不抖。

                          ⚠️ 槽位只挂在**最后一条助手消息**上（`isStreamingLast`）：历史消息后面
                          不能留一片空白。整轮结束时槽位跟着撤掉，那一下由下面的操作行接上。
                        */}
                        {isStreamingLast && message.role === 'assistant' && (
                          <StreamingStatusNotice
                            parts={message.parts}
                            waitingForUser={!!pendingConfirms?.length || !!Object.keys(followup?.requests ?? {}).length}
                            retryNotice={retryNotice}
                            reconnectNotice={reconnectNotice}
                          />
                        )}
                        </ChatBody>
                      </MessageContent>

                      {/* 本轮改动汇总：紧贴正文之下（结果）。「本轮用量」不在这里 —— 它是操作行
                          最前面那颗图标（见 `renderActions` / `MessageActionRow`）。

                          ⚠️ **本轮没结束时一律不渲染**：`write` 一返回 `fileChangesOf`
                          就能认出改动，但流式期间把卡片挂出来会让「改了什么」在模型还没说完时
                          提前出现（还会把下面的内容高度顶一下）。等这一轮真正落定（`isStreamingLast`
                          为假）再显示 —— 与操作行 / 用量的出现时机一致。 */}
                      {!isStreamingLast && renderArtifacts?.(message)}

                      {/* 流式末条整行不渲染（含占位）—— 理由与代价见上面 `showActions` */}
                      {actions && showActions ? actions : null}
                    </Message>
                  </MessageScrollerItem>
                )
                  }}
                </DeferredMessage>
               })}
            </>
          )}
        </ConversationContent>
      </Conversation>

      {/* 消息目录：右缘一列横杠，hover 展开成摘要清单（见 MessageOutline） */}
      {outline ? (
        <MessageOutline
          messages={messages}
          renderedStart={hiddenCount}
          onJump={jumpToMessage}
        />
      ) : null}

      {/* 会话内查找（Ctrl/Cmd+Shift+F）：浮在消息区右上角，不开时不占位（见 chat-find.tsx） */}
      <ChatFind
        panelRef={panelRef}
        messages={messages}
        onRevealMatch={revealSearchMatch}
        // 补齐数据供纯文本检索，但不展开全部正文；只在命中跳转时挂载目标。
        onSearchActive={(enabled) => {
          searchEnabledRef.current = enabled
          if (!enabled) return
          if (!conversationId || searchLoadingRef.current === conversationId) return
          searchLoadingRef.current = conversationId
          void (async () => {
            try {
              while (searchEnabledRef.current && panelConversationId.current === conversationId &&
                (useAgentStore.getState().slices[conversationId]?.historyStart ?? 0) > 0) {
                const count = await useAgentStore.getState().loadOlderMessages(conversationId)
                if (!count || panelConversationId.current !== conversationId) break
              }
            } catch (error) {
              if (searchEnabledRef.current) toast.error(error instanceof Error ? error.message : tr('未知错误'))
            } finally {
              if (searchLoadingRef.current === conversationId) searchLoadingRef.current = null
            }
          })()
        }}
      />
    </div>
    </QuoteJumpProvider>
  )
}

function ChatBody({ user, editing, children }: { user: boolean; editing?: boolean; children: ReactNode }) {
  if (!user) return <div data-quote-root="" className="flex w-full min-w-0 flex-col gap-2">{children}</div>
  return (
    <Bubble align="end" variant="muted">
      <BubbleContent data-quote-root="" className={cn(
        'flex flex-col gap-2 text-[0.9375rem]',
        editing && 'opacity-60 ring-2 ring-ring/70 ring-offset-2 ring-offset-background'
      )}>{children}</BubbleContent>
    </Bubble>
  )
}

/** 没给 `emptyState` 时的兜底空态 */
function DefaultEmptyState() {
  const tr = useT()
  return (
    <EmptyHeader>
      <EmptyMedia variant="icon"><MessageSquare /></EmptyMedia>
      <EmptyTitle>{tr('还没有消息')}</EmptyTitle>
    </EmptyHeader>
  )
}

/**
 * 「第 N 次重试」提示条的入参。
 *
 * `resume` = 断点续跑：这一次不是从头重来，而是接着失败的那一步（已渲染内容只回滚到
 * 最后一个落定工具结果）。提示文案不再区分两种重试，统一显示「第 N 次重试」。
 *
 * `message` = 这次失败的原文（服务端 `retry.message` 透传）。有它就显示成次数后面的
 * 问号图标（悬停看全文），用户能立刻分清是上游限流（改并发 / 等配额）还是网络断了。
 */
type RetryNoticeView = {
  attempt: number
  maxRetries: number | null
  resume?: boolean
  message?: string
}

/**
 * 重试失败原因的问号提示。
 *
 * `Tooltip` 在触屏上被整体停用（`packages/ui/tooltip.tsx`：没有悬停语义），问号会变成
 * 「点了没反应」。所以触屏改用**点开**的 Popover —— 判据与虚拟键条同源（输入能力，
 * 不是视口宽度），手机横屏 / 平板一样命中。
 */
function RetryErrorHint({ message }: { message: string }) {
  if (isTouchOnlyInput()) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={message}
            className="inline-flex items-center text-destructive"
          >
            <CircleHelp className="size-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          className="w-auto max-w-xs text-xs whitespace-pre-wrap break-words"
        >
          {message}
        </PopoverContent>
      </Popover>
    )
  }
  return (
    <IconTip label={<span className="block max-w-xs whitespace-pre-wrap break-words">{message}</span>}>
      <span
        role="img"
        aria-label={message}
        className="inline-flex cursor-help items-center text-destructive"
      >
        <CircleHelp className="size-3.5" />
      </span>
    </IconTip>
  )
}

/**
 * 「第 N 次重试」提示条（单条自替换）。
 *
 * 调用方用 `key={attempt}` —— 次数变化时整条重建，从而**重放一遍入场动画**
 * （只在同一节点上改文本不会重新触发 CSS 动画）。因为 `retryNotice` 只有一份
 * （每次重试覆盖上一条），屏幕上任何时刻只有这一条。
 *
 * 失败原文放在问号的提示里（桌面悬停 / 触屏点开），不再占行内宽度：这一行住在固定高度的
 * 状态槽里（见 `MessageList` 里那段 `min-h-5` 的说明），一条上游报文换行就会让内容高度在
 * 流式途中抖动。没有原文时不渲染图标。
 */
function RetryRow({ notice }: { notice: RetryNoticeView }) {
  const tr = useT()
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground animate-in fade-in slide-in-from-bottom-1 duration-300"
    >
      <RotateCw className="size-3.5 shrink-0 animate-spin" />
      <span className="shrink-0">{tr('第 {attempt} 次重试', { attempt: notice.attempt })}</span>
      {notice.message && <RetryErrorHint message={notice.message} />}
    </div>
  )
}

/**
 * 流式期间消息底部那一行的**状态提示**：按优先级挑一条渲染。
 *
 * - 断线重接中：连接断了（页面切后台 / 电脑休眠 / 网络切换最常见），服务端那轮还在跑。
 *   这条必须盖过其余两种 —— 不然用户看到「正在思考」转圈，以为模型在憋一个长回答。
 * - 模型重试中：第 N 次重试（失败原文挂在次数后的问号 tooltip 里）。
 * - 其余：普通「正在思考…」。
 */
function StreamingStatusNotice({
  parts,
  waitingForUser,
  retryNotice,
  reconnectNotice
}: {
  parts: AgentChatMessage['parts']
  waitingForUser: boolean
  retryNotice: RetryNoticeView | null
  reconnectNotice: { attempt: number } | null
}) {
  const tr = useT()
  const [pausedSnapshot, setPausedSnapshot] = useState<AgentChatMessage['parts'] | null>(null)
  const canWait = !waitingForUser && !retryNotice && !reconnectNotice
  useEffect(() => {
    if (canWait) return scheduleTextPause(parts, setPausedSnapshot)
  }, [parts, canWait])

  if (reconnectNotice) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center gap-2 text-sm text-muted-foreground animate-in fade-in slide-in-from-bottom-1 duration-300"
      >
        <Unplug className="size-3.5 shrink-0" />
        <span>
          {tr('连接中断，正在重连（第 {attempt} 次）…', { attempt: reconnectNotice.attempt })}
          <span className="ml-1 text-xs">{tr('服务端这一轮还在跑，接上就继续')}</span>
        </span>
      </div>
    )
  }
  if (retryNotice) {
    return <RetryRow notice={retryNotice} />
  }
  return <ThinkingRow placeholder={waitingForUser || waitingIndicatorSlot(parts, pausedSnapshot) === 'placeholder'} />
}

/**
 * 只有「复制」的操作行：容器工作台的历史消息在容器里，改不了也删不掉，
 * 所以 `onEdit` / `onDelete` 都不给（见 `MessageActionRow`）。
 *
 * `onFork` 可选传入「从此签出」（ACP 与内置会话同一语义）。
 * `usageSlot` 可选传入「本轮用量」那颗图标（与主会话同形：挨在复制左边）。
 */
export function CopyOnlyActions({
  message,
  conversationId,
  index,
  total,
  onFork,
  usageSlot,
  onBackToPreviousUser
}: MessageActionArgs & { onFork?: () => void; usageSlot?: ReactNode }): ReactNode {
  // 含本条在内、从本条往后的消息条数（与主会话同口径）
  return (
    <MessageActionRow
      message={message}
      conversationId={conversationId}
      deleteCount={total - index}
      onFork={onFork}
      usageSlot={usageSlot}
      onBackToPreviousUser={onBackToPreviousUser}
    />
  )
}

// ---------------------------------------------------------------------------
// 输入区
// ---------------------------------------------------------------------------

/**
 * 输入区外壳的两种排布。
 *
 * - `page`（主会话）：整块可滚（待发送队列长了要能滚），列宽与消息列一致（`max-w-3xl`）；
 * - `panel`（容器工作台）：面板可能只有 380px 宽，上下留白收一档，输入框列左右用 `px-3`。
 *
 * ⚠️ 这里以前镜像了消息区滚动容器的 `scrollbar-gutter`（消息列在「面板宽 − 槽位」里居中，
 * 输入框得落在同一坐标系）。现在消息区**不画滚动条也不留槽位**（见 `Conversation`），
 * 宽度恒定，那份补偿已撤掉 —— 别再给哪一侧补 padding 去「对齐槽位」，那会真的错开。
 */
export type ChatComposerVariant = 'page' | 'panel'

export interface ChatComposerProps {
  value: string
  onChange: (value: string) => void
  /** 发送（Enter 或点发送钮）；本轮在跑时入队，等本轮结束按序自动发 */
  onSubmit: () => void
  /**
   * 只入队、不立刻发（发送方式下拉里的「放入队列」）。不传 = 显示单颗发送钮。
   * 见 `Composer` 上同名字段。
   */
  onEnqueue?: () => void
  /** 「放入队列」不可用（编辑态）：菜单项灰掉并给出原因 */
  enqueueDisabled?: boolean
  /** 停止（点停止钮，或输入框里按 Esc） */
  onCancel: () => void
  onClearAttachments?: () => void
  onCancelEdit?: () => void
  streaming: boolean
  /** 输入框与发送钮一并不可用（会话未就绪 / 没选工作区…） */
  disabled?: boolean
  /** 只禁发送、不禁输入：发送钮灰掉、Enter 不出手 */
  sendDisabled?: boolean
  /** 禁发原因（上传附件中等）：传给发送钮 tooltip */
  sendDisabledHint?: string
  /** 有附件没文字也允许发送：解除「草稿为空」对发送钮的禁用（Enter 仍走 sendDisabled） */
  allowEmptySend?: boolean
  /**
   * 提交后到「这一轮真的开跑」之间，把发送钮换成转圈（且不可点）。
   *
   * 新建 ACP 要起进程并建立会话；已有 ACP 会话也可能需要检测 / 恢复。
   * 等待时禁重复提交，但不清空或禁用输入。
   */
  sending?: boolean
  /** 准备阶段的说明：输入框内可见，同时用于发送钮 tooltip 与无障碍名称。 */
  sendingHint?: string
  placeholder?: string
  /** 操作行左侧（工作区 / 权限） */
  leading?: ReactNode
  /** 操作行右侧、**发送钮左边**（模型） */
  trailing?: ReactNode
  /**
   * 输入框卡片内的 `header`（渲染在同一张卡片内，与 textarea 浑然一体），
   * 如主会话的「待发送队列」。
   */
  header?: ReactNode
  /**
   * 输入框**上方**、卡片之外的内容：运行中的子智能体、后台任务之类。
   * 与 `header` 的区别是它不带卡片底色与分隔线。
   */
  above?: ReactNode
  /**
   * 顶替输入卡片的内容（待答复的权限卡 / 待回答的提问卡）：位置、宽度与输入框完全一致。
   *
   * 审批 / 提问期间 agent 正停着等答复，输入框没有用处；让卡片**盖住输入框区域**
   * 比把它摞在输入框上方更醒目，也不会把输入框越顶越高。
   *
   * ⚠️ 它同时顶掉 `above`（浏览器 / MCP 工具条、后台任务）：那两样在等答复期间既点不动、
   * 也没有可操作的对象，留着就只是把卡片往下推。
   */
  cover?: ReactNode
  /**
   * 输入框**下方**、卡片之外的内容：常驻状态横条（工作区 / git 分支 / 权限档 / 上下文占用）。
   *
   * 与 `above` 对称（同一对齐壳内、卡片外，不带底色）。放在卡片**外**而不是 `leading`：
   * 卡片内的操作行只留输入相关控件，状态类信息集中在这一条，窄屏也不会把模型 / 发送挤变形。
   */
  below?: ReactNode
  /** 暴露输入框手柄（划选引用 / 语音插入 / 聚焦；替代原来的 textarea 引用） */
  composerRef?: React.RefObject<import('@fizz/agent-kit/features/chat/composer-editor').ComposerHandle | null>
  /**
   * 粘贴 / 拖拽进来的文件（截图、图片、从资源管理器拖来的文件）；透传给 `Composer`。
   * 不传 = 本输入框没有附件区（工作台 / ACP 会话），也不接管粘贴与拖放。
   */
  onAttachFiles?: (files: File[]) => void
  /** 斜线命令（不传 = 无此功能）；透传给 Composer 的 `/` 命令浮层 */
  slashCommands?: import('@fizz/agent-kit/shared/lib/slash-commands').SlashCommand[]
  /** 命令执行上下文（与 slashCommands 一同传） */
  slashContext?: import('@fizz/agent-kit/shared/lib/slash-commands').SlashCommandContext
  /**
   * `@` 点名混合搜索：输入框里敲 `@` 时同时搜文件、技能等（不传 = 无此功能）。
   *
   * 选中后由输入框自己把 `@词` 原地换成对应类型的点名节点，调用方不需要
   * 再收一份状态 —— 发出去的内容与用户看到的一字不差。
   */
  onSearchMentions?: (query: string) => Promise<import('@fizz/agent-kit/shared/lib/mention-types').MentionSearchResult>
  /** 点输入框里已经选好的点名（按 kind 做不同处理；不传 = 只上色，不可点） */
  onOpenMention?: (item: import('@fizz/agent-kit/shared/lib/mention-types').MentionItem) => void
  /**
   * 点输入框里的引用：跳回被引用的那段消息并高亮它（不传 = 引用只是不可点的 chip）。
   *
   * 会话里默认由 `ChatSurface` 自己的 `revealQuote` 提供（见那边的 `QuoteJumpContext`），
   * 这个 prop 只是给不经 `ChatSurface` 的宿主（工作台等）留的口子。
   */
  onOpenQuote?: (mark: import('@fizz/agent/quote-pointer').QuoteMark) => void
  variant?: ChatComposerVariant
  /** 紧凑输入框（初始高度两行）—— 窄面板里的助手用，见 Composer 的 compact */
  compact?: boolean
  /**
   * 语音快捷键的作用域（本输入框所属的标签 key）：`voiceStart / Stop` 广播里带着
   * 焦点组当前标签的 key，只有对得上的输入框开麦 —— 分屏时两栏不能一起收音。
   * 见 `Composer` 的 `voiceScope`；不传的宿主退回「焦点在自己卡片里」。
   */
  voiceScope?: string | null
}

/**
 * 会话输入区：与消息列逐像素对齐的壳 + 共用的 `Composer`。
 *
 * 草稿由调用方持有（主会话的在 `PromptInputProvider` 里，工作台的是它自己的 `useState`），
 * 这里不替它们做决定。
 */
export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onEnqueue,
  enqueueDisabled,
  onCancel,
  onClearAttachments,
  onCancelEdit,
  streaming,
  disabled,
  sendDisabled,
  sendDisabledHint,
  allowEmptySend,
  sending,
  sendingHint,
  placeholder,
  leading,
  trailing,
  header,
  above,
  cover,
  below,
  composerRef,
  onAttachFiles,
  slashCommands,
  slashContext,
  onSearchMentions,
  onOpenMention,
  onOpenQuote,
  variant = 'page',
  compact,
  voiceScope
}: ChatComposerProps) {
  const panel = variant === 'panel'
  return (
    <div
      className={panel ? 'shrink-0 pt-3 pb-3 overflow-y-auto' : 'shrink-0 overflow-y-auto'}
    >
      {/*
        ⚠️ `above`（审批卡 / 当前任务卡）与 `Composer` 必须在**同一个对齐壳**里：
        壳只有一处定义（宽度上限 max-w-3xl + 左右内边距），所以权限卡的宽度永远
        与输入框卡片、与消息列逐像素对齐 —— 三者在同一坐标系里。
        以前 `above` 单独套了个 `px-3` 的壳（不限宽），面板一宽权限卡就铺满、输入框
        却限在 768px，同一块区域里两种宽度；现在两者同壳，`space-y-2` 统一给间距
        （卡片自身的 `mb-*` 已去掉，间距不再由卡片自己带 —— 免得两处叠加成 16px）。
      */}
      <div
        className={
          panel
            ? 'mx-auto w-full max-w-3xl space-y-2 px-3'
            : /*
               * 底部内边距从 `sm:pb-6`（24px）收到 `sm:pb-2`（8px）：用户明确要求
               * 「消息列表下面空白太大不能接受」。这一层紧挨着消息区，它的 `pb`
               * 就是「消息列底部 → 输入框卡片」那一段空白的主体（原来 24px）。
               * 顶部维持 `pt-2`：输入框上方要跟消息留出视觉间隔，那一段不算「底部空白」。
               */
              'mx-auto w-full max-w-3xl p-2 sm:px-6 sm:pb-4'
        }
      >
        {/*
          `cover` 顶替的是**整块输入区**（工具条 + 卡片），不只是卡片本身。
          提问 / 审批期间发不出消息：浏览器 / MCP 开关点不动、后台进程也只是「顺便看一眼」，
          留在卡片上方只会把「现在必须答」的那张卡往下挤。所以 cover 一出现，above 整块让位
          （两处调用方都不用各自判断，`AssistantPanel` 本来就没传 above）。
        */}
        {cover ? null : above ? <div className="space-y-2 mb-1">{above}</div> : null}
        {cover ?? (
          <Composer
            value={value}
            onChange={onChange}
            onSubmit={onSubmit}
            onEnqueue={onEnqueue}
            enqueueDisabled={enqueueDisabled}
            onCancel={onCancel}
            onClearAttachments={onClearAttachments}
            onCancelEdit={onCancelEdit}
            streaming={streaming}
            disabled={disabled}
            sendDisabled={sendDisabled}
            sendDisabledHint={sendDisabledHint}
            allowEmptySend={allowEmptySend}
            sending={sending}
            sendingHint={sendingHint}
            placeholder={placeholder}
            leading={leading}
            trailing={trailing}
            header={header}
            composerRef={composerRef}
            onAttachFiles={onAttachFiles}
            slashCommands={slashCommands}
            slashContext={slashContext}
            onSearchMentions={onSearchMentions}
            onOpenMention={onOpenMention}
            onOpenQuote={onOpenQuote}
            compact={compact}
            voiceScope={voiceScope}
          />
        )}
        {below ? <div className="flex min-w-0 items-center gap-2 px-1 bg-sidebar/60 rounded-b-lg mx-3">{below}</div> : null}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 组合：会话主界面
// ---------------------------------------------------------------------------

/**
 * 会话主界面：消息列表 + 输入框（+ 落底指示器）。
 *
 * 两个会话视图的**共同骨架**就是这一个组件；调用方只负责传数据与两侧特有的槽位内容。
 *
 * `list` / `composer` 分成两组而不是拍平成一组：`streaming`、`header` 这两个名字两边都有
 * 但**含义不同**（消息列表的 `header` 是消息流上方的 sticky 条，输入区的 `header` 是
 * 卡片内的待发送队列），拍平必然互相盖掉。
 */
export interface ChatSurfaceProps {
  list: Omit<MessageListProps, 'renderActions'> & {
    renderActions?: (args: MessageActionArgs) => ReactNode
  }
  /** 函数槽把草稿订阅放进独立输入组件，逐字更新不再向消息列表传播。 */
  composer: ChatComposerProps | ((render: (props: ChatComposerProps) => ReactNode) => ReactNode)
  /**
   * 这棵会话视图的根节点。
   *
   * 给 `MessageQuoteLayer` 用：分屏时两栏同时挂着浮层，必须按「选区落在谁家」区分，
   * 否则两栏都会弹、点下去写进另一栏的输入框（见 `quotes.tsx` 的 `scopeRef`）。
   */
  rootRef?: React.Ref<HTMLDivElement>
  /** 消息列表与输入框之间的内容（错误条之类） */
  between?: ReactNode
  /**
   * 工具卡里「点文件名 → 在右侧文件面板里打开」的能力（见 `features/files/open-file.ts`）。
   *
   * 由**会话面板**（`ChatPanel`）给：它才知道这个标签的面板 key 与会话所属工作区。
   * 不传 / `null` = 没有文件面板可开（容器工作台的片段渲染、终端助手），
   * 工具卡上的路径保持普通文字。
   *
   * ⚠️ 引用必须稳定：它是 context 的值，一变整列 memo 过的 `PartView` 都会白重渲。
   */
  fileOpener?: WorkspaceFileOpener | null
  /**
   * 应用状态：输入框上方「后台任务」那枚入口要靠 `app.api` 拉**当前会话**名下在跑的命令。
   *
   * 不传（容器侧的片段渲染 / 终端助手）就只剩子智能体那枚入口 —— 那边本来也没有
   * 本会话的后台任务语义。子智能体入口不依赖它（数据来自 `list.messages`）。
   */
  app?: AgentApp
}

/**
 * 会话主界面 + **子智能体过程视图**的宿主。
 *
 * ## 为什么子智能体视图挂在这一层
 *
 * 它是「消息列表 + 输入框」的边界：盖住时输入框也跟着被盖住（子智能体只读，不能对它
 * 发消息），返回时两样一起回来。挂在 `MessageList` 里就只能盖住消息区，输入框还杵在
 * 下面 —— 用户会以为在跟子 agent 说话。
 *
 * ## 为什么是**覆盖层**而不是换掉主列表
 *
 * 换掉的话主列表会卸载重挂：滚动位置丢了、返回后跳到底部；更糟的是主会话可能正在流式
 * 输出，卸载期间的增量全靠重新拉历史补。覆盖层让主列表一直活着 —— 返回时位置、草稿、
 * 流式全都还是原样。
 *
 * ## 为什么不存 `delegation` 快照
 *
 * 子智能体跑着的时候每帧都会重建 `delegation` 对象。只存快照的话，运行中打开看到的是
 * 「点开那一刻」的过程，后面全冻住。所以只存 `toolCallId`，每次渲染从当前消息里重新取
 * （见下面的 `findDelegation`），流式期就能跟着往下走。找不到（消息被删 / 切了会话）
 * 就退回打开时的快照，不会白屏。
 */
export function ChatSurface({
  list,
  composer,
  between,
  fileOpener,
  app,
  rootRef
}: ChatSurfaceProps) {
  /** 正在看的子智能体：工具调用 id + 兜底快照 */
  const [viewing, setViewing] = useState<{
    toolCallId: string
    delegation: SubagentDelegation
  } | null>(null)
  /** 覆盖层：进子智能体时把焦点从输入框抢走，否则按回车会把字发进被盖住的主会话 */
  const overlayRef = useRef<HTMLDivElement | null>(null)
  /**
   * 输入框里的引用 chip → 「跳回源消息并高亮」。
   *
   * 那个动作只有 `MessageList` 做得了（它拿着 `panelRef` 与窗口化的消息列表），而输入框
   * 是本组件渲染的 —— 由 `MessageList` 往这个 ref 里登记，输入框那边只负责调。
   */
  const quoteJumpRef = useRef<((mark: QuoteMark) => void) | null>(null)
  const openQuote = useCallback((mark: QuoteMark) => {
    quoteJumpRef.current?.(mark)
  }, [])

  /** ⚠️ 引用要稳定：它是 context 的值，变了会让整列 `PartView`（都 memo 了）白重渲 */
  const openSubagent = useCallback<OpenSubagent>(
    (toolCallId, delegation) => setViewing({ toolCallId, delegation }),
    []
  )
  const closeSubagent = useCallback(() => setViewing(null), [])

  /*
   * 切会话就退出子智能体视图。
   *
   * 不靠 `findDelegation` 找不到来自动退出：它找不到时还要用快照兜底（历史刚加载的
   * 一瞬间会找不到），两者混在一起会「切了会话还停在上一个会话的子智能体里」。
   */
  const conversationId = list.conversationId
  useEffect(() => {
    setViewing(null)
  }, [conversationId])

  // Esc 返回主会话：与弹窗的惯用键一致，进子智能体后不用去找那颗按钮。
  // 焦点在覆盖层里，keydown 会冒泡到 window，所以监听 window 就够。
  useEffect(() => {
    if (!viewing) return
    overlayRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setViewing(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [viewing])

  /**
   * 当前会话里**还在跑**的子智能体（输入框上方那枚「子智能体」入口的数据源）。
   *
   * 每次渲染现扫消息：子智能体每帧都会重建 `delegation`，缓存下来的只会是过期快照。
   * 消息量级是「一轮对话几十条 part」，扫一遍比维护一份同步状态便宜且不会漏。
   */
  const runningSubagents = collectRunningSubagents(list.messages, list.streaming)

  const renderComposer = (props: ChatComposerProps): ReactNode => (
    <ChatComposer
      {...props}
      onOpenQuote={props.onOpenQuote ?? openQuote}
      // 工具栏与活动入口共享一行；「停止朗读」和后台任务 / 子智能体药丸排在一起、整体居右，
      // 哪边出现就显示哪边。
      above={
        <div data-composer-dock-row="" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {props.above}
          </div>
          <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5">
            <AutoReadAloudStopButton conversationId={conversationId} />
            <ComposerDock
              app={app}
              conversationId={conversationId}
              subagents={runningSubagents}
              onOpenSubagent={openSubagent}
            />
          </div>
        </div>
      }
    />
  )

  return (
    <div ref={rootRef} className="relative flex min-h-0 flex-1 flex-col">
      {/*
        工具卡里那截文件路径的「点开」能力由宿主递下去（见 `features/files/open-file.ts`）：
        只有宿主知道这个视图的面板 key 与会话所属的工作区，消息流深处拿不到。
        `null` = 没有文件面板可开（容器工作台 / 终端助手），文件名保持普通文字。
      */}
      <WorkspaceFileOpenerProvider value={fileOpener ?? null}>
        <SubagentViewProvider value={openSubagent}>
          <MessageFoldStateProvider key={conversationId ?? 'no-conversation'}>
            <MessageList {...list} quoteJumpRef={quoteJumpRef} />
          </MessageFoldStateProvider>
        </SubagentViewProvider>
      </WorkspaceFileOpenerProvider>
      {between}
      {typeof composer === 'function' ? composer(renderComposer) : renderComposer(composer)}
      {viewing ? (
        /*
         * 铺满整个 surface（含输入框）：`z-20` 高于消息区与输入区，低于 Dialog 的 portal。
         * `tabIndex={-1}` 只为可编程聚焦，键盘进来后不会再 Tab 到后面的主会话。
         */
        <div
          ref={overlayRef}
          tabIndex={-1}
          className="absolute inset-0 z-20 flex flex-col bg-background outline-none"
        >
          <SubagentTranscript
            delegation={findDelegation(list.messages, viewing.toolCallId) ?? viewing.delegation}
            onBack={closeSubagent}
          />
        </div>
      ) : null}
    </div>
  )
}

/**
 * 从消息流里按 `toolCallId` 找那份 delegation。
 *
 * 扫全部消息而不是只扫末条：子智能体可能连着好几轮都在派活，而打开的是历史上任意一张卡。
 * 同名 toolCallId 在一份历史里是唯一的（模型每次调用都自己生成 id），所以命中即是。
 */
function findDelegation(
  messages: AgentChatMessage[],
  toolCallId: string
): SubagentDelegation | null {
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'tool-call' && part.toolCallId === toolCallId && part.delegation) {
        return part.delegation
      }
    }
  }
  return null
}

/**
 * 子智能体的完整过程：**把 `delegation.parts` 当成一条普通助手消息**交给 `MessageParts`。
 *
 * 「attach 进子智能体、看到的消息和主任务一模一样」的全部实现就是这一句 —— 不复制渲染逻辑，
 * 所以折叠条、思考条、工具卡、正文的观感天然一致：跑着时正文逐段露出、思考与工具收进
 * 一条过程，跑完后合成一条「已工作 N 秒」，跟主对话完全同源。
 *
 * ⚠️ 这里是 `MessageParts` 引用自己：子 agent 没有派活工具（只读白名单），`parts` 里不会
 * 再有 `delegation`，所以不会无限套娃。
 *
 * ⚠️ 标题**不用**派活卡的工具卡标题（`part.label`，会变成「侦察代码库」之类），
 * 这里要的是稳定的「子智能体 · 侦察」。
 */
function SubagentTranscript({
  delegation,
  onBack
}: {
  delegation: SubagentDelegation
  onBack: () => void
}) {
  const tr = useT()
  const { subagentId, name, task, parts, status, startedAt, endedAt, result } = delegation
  const running = status === 'running'
  /** 后台运行同样持续收到过程事件：过程区按「进行中」渲染，头部文案仍标明后台 */
  const active = running || status === 'background'
  const elapsed = endedAt != null ? endedAt - startedAt : undefined
  const shownParts = parts
  /** 一句话说清「它现在 / 最后怎么了」—— `empty` / `failed` 就是用户最想知道的两种 */
  const stateText = running
    ? tr('运行中…')
    : status === 'empty'
      ? tr('跑完了，但没有产出结论')
      : status === 'failed'
        ? tr('执行失败（详情只在服务端日志里）')
        : status === 'aborted'
          ? tr('已中止')
          : status === 'background'
            ? tr('后台运行中')
            : elapsed != null
            ? tr('已工作 {time}', { time: workDurationLabel(elapsed) })
            : tr('已完成')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-border/60 px-2 py-1.5 sm:px-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          aria-label={tr('返回主会话')}
          className="-ml-1 h-7 shrink-0 gap-1 px-1.5 text-xs"
        >
          <ChevronLeft className="size-4" />
          {tr('返回主会话')}
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="shrink-0 text-xs font-medium text-foreground">
            {tr('子智能体 · {name}', { name: name ?? SUBAGENT_META[subagentId]?.name ?? subagentId })}
          </span>
          <span className="truncate text-xs text-muted-foreground">{stateText}</span>
        </div>
      </div>

      <Conversation
        className="min-h-0 flex-1"
        // 打开时落底一次（看最新一步）；流式中再按平滑跟随往上走
        resetKey={`subagent-${startedAt}`}
        smoothResize={active}
      >
        <ConversationContent className="mx-auto w-full max-w-3xl px-2 py-3 sm:px-6">
          {/*
            派给它的任务 → **一条用户消息**，而不是头栏下面那块说明条。

            子智能体的心智模型就是「主 agent 给它发了一条消息」：任务原文右对齐、进气泡，
            跟主会话里你发出去的那条长得一模一样，助手的过程接在下面。做成固定说明条的话，
            它既不随消息流滚走（长过程里永远占着首屏）、也不像「说过的话」——用户得自己
            转换一次「这行灰字是它的输入」。
          */}
          {task.trim() ? (
            <Message align="end" className="group is-user mb-6">
              <MessageContent>
                <ChatBody user>
                <MessageParts
                  message={{
                    id: `subagent-task-${startedAt}`,
                    role: 'user',
                    parts: [{ type: 'text', text: task }],
                    createdAt: startedAt
                  }}
                  index={0}
                  total={1}
                  streaming={false}
                />
                </ChatBody>
              </MessageContent>
            </Message>
          ) : null}
          {shownParts.length ? (
            <Message className="group is-assistant mb-6">
              <MessageContent className="text-[0.9375rem]">
                <MessageParts
                  message={{
                    id: `subagent-${startedAt}`,
                    role: 'assistant',
                    parts: shownParts,
                    createdAt: startedAt,
                    // 与主消息同口径：只在没有 usage 时单独给耗时，抬头才会报「已工作 N 秒」
                    ...(elapsed != null && !active ? { durationMs: elapsed } : {})
                  }}
                  index={0}
                  total={1}
                  streaming={active}
                />
              </MessageContent>
            </Message>
          ) : (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {tr('还没有过程记录')}
            </div>
          )}
        </ConversationContent>
      </Conversation>
    </div>
  )
}
