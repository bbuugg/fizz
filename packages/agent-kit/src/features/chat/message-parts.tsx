"use client";

/**
 * 消息渲染零件：一条消息的「正文」怎么画（思考行 / 折叠的思考与工具 / 提问卡 / 操作行）。
 *
 * 这些零件原来长在 `ChatPanel` 里，容器工作台（`flow/node-workbench`）为了跟主会话
 * 同一套观感，直接 import 那一整个面板文件 —— 面板文件把 `useAgentApp`（工作区列表、
 * 会话列表、模型配置…）一起拖了进来，容器侧其实一个都不用。这里把它们单独成文件：
 * **只依赖 `@fizz/contracts` 的消息类型**，任何有消息流的宿主都能直接用。
 */
import { Fragment, memo, useMemo, useState, type ReactNode } from 'react'
import { ArrowUp, Check, Copy, GitBranch, Pencil, RotateCw, Trash2 } from 'lucide-react'
import { WorkingOrb } from '@fizz/ui/working-orb'
import { TraceIcon, TraceLine, TraceTitle } from '@fizz/ui/trace'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { AutoReadAloud } from '@fizz/agent-kit/features/chat/AutoReadAloud'
import { MessageReadAloudButton } from '@fizz/agent-kit/features/chat/MessageReadAloudButton'
import { Sources } from './ProcessTrace'
import { taskProgress, webSourcesOf } from '@fizz/agent-kit/shared/lib/process-adapters'
import { MessageImageGallery } from './MessageImageGallery'
import { PartView } from '@fizz/agent-kit/features/chat/PartView'
import { TurnStepGroup } from '@fizz/agent-kit/features/chat/TurnStepGroup'
import {
  isStepInFlight,
  turnStepActivity,
  turnStepPreview,
  turnStepSummary,
  workDurationLabel
} from '@fizz/agent-kit/shared/lib/turn-step'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { useMessageDisplayPrefs } from '@fizz/agent-kit/shared/lib/message-display-prefs'
import {
  clipboardHtmlOf,
  coalescePartFragments,
  isAwaitingApproval,
  isBlankPart,
  isErrorText,
  isStoppableToolRunning,
  textOf
} from '@fizz/agent-kit/shared/lib/parts'
import { textOutputAfterByPart } from '@fizz/agent-kit/shared/lib/turn-step'
import {
  normalizeFollowup,
  formatFollowupAnswer,
  getResumedFollowup,
  isUnansweredFollowup
} from '@fizz/agent-kit/shared/lib/ask-followup'
import { formatMessageTime, formatMessageTimeExact } from '@fizz/agent-kit/shared/lib/message-time'
import { writeClipboard, writeClipboardRich } from '@fizz/agent-kit/shared/lib/clipboard'
import { plainTextOfComposer } from '@fizz/agent-kit/shared/lib/composer-doc'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { isStandalonePluginTool } from '@fizz/agent-kit/shared/lib/plugin-tool-views'
import {
  useEnsurePluginToolClients,
  usePluginToolViewsVersion
} from '@fizz/agent-kit/features/plugins/plugin-tool-ui'
import type { AgentMessagePart, AskFollowupAnswer, AgentConfirmRequest } from '@fizz/contracts/types'
import type { AgentChatMessage } from '@fizz/contracts/agent-api'

/**
 * 消息底部的「正在思考…」行：还没有任何 part 时、以及「在等模型下一步」时共用同一个观感。
 *
 * 用 TraceLine / TraceTitle 的运行中状态，使这里的流光与「正在工作…」使用同一套样式。
 *
 * `placeholder`：给消息底部那个「状态行槽位」占位用（这时没什么可报，比如工具刚出结果、
 * 模型还没开始下一步）。占位借的是**同一份排版**而不是写死高度 —— `text-sm` 的行高跟
 * 字号倍率走，固定 `h-5` 跟界面密度走，两者不等时占位会和真行差 1~2px，这一行每次
 * 出现 / 撤掉都会把内容顶一下。`invisible` 只藏绘制，布局照占；顺带别让扫光在空中白转。
 */
export function ThinkingRow({ placeholder = false }: { placeholder?: boolean }) {
  // 订阅语言：切成英文后这行字要跟着变（`useT()` 同时提供文案）
  const tr = useT()
  return (
    <TraceLine status={placeholder ? undefined : 'running'} className={placeholder ? 'invisible' : undefined}>
      <TraceIcon>{!placeholder && <WorkingOrb />}</TraceIcon>
      <TraceTitle>{tr('正在思考…')}</TraceTitle>
    </TraceLine>
  )
}

/**
 * 提问卡的接线（**容器工作台没有**作答通道，故整项可选）。
 *
 * 这里只判「有没有对应 toolCallId 的待答提问」，从不读它的字段，所以值类型取 unknown。
 * 抽出来是为了让 `MessageParts` 不再依赖 `AgentApp` —— 否则容器侧复用不了它。
 */
export interface MessageFollowupBridge {
  requests: Record<string, unknown>
  onResolve: (toolCallId: string, answer: AskFollowupAnswer | null) => void
  /**
   * 「补答」通道：那一轮已经结束了（应用退出 / 点了停止 / 进程崩了），答案回填不到
   * 工具里，只能当一条新消息发出去。不传 = 补答按钮不出现（容器侧没有发送语义）。
   *
   * 参数是**已经拼好的整条消息文本**（见 `formatFollowupAnswer`）—— 拼装规则放在
   * `shared/lib/ask-followup.ts` 里，这一层不碰格式。
   */
  onResume?: (text: string) => void
}

/**
 * 渲染一条消息的全部 parts（`MessageList` 消息循环里的 parts.map 就委托到这里）。
 *
 * 助手消息**两个阶段各有一套折叠口径**，靠同一段分组代码实现（差别只在「正文要不要收」）：
 *
 * 1. **流式中**：正文一段都不收（正在写的字必须看得见），但**思考 / 工具调用一律收进分组** ——
 *    包括最后那段正文之后的尾巴（正在思考 / 正在跑命令的那几步）。抬头左格报**最后做的那一件事**
 *    （工具的 `intent`，没有就工具名）、右格报**这一步的内容**（思考最后一行 / 命令 / 路径），
 *    **不报耗时** —— 读起来是 `[跑一下单测 · $ pnpm test] → 正文 → [思考中… · 最后一行]`。
 * 2. **一轮结束**（助手消息且不是正在流式的末条 —— 完成判据见 `turnDone` 的注释）：
 *    所有组连成**一个**（前面各段正文、思考、工具调用、提问卡……），**这时抬头才换成**
 *    整轮耗时（拿不到 usage 时退回 `turnStepSummary` 的计数）。
 *
 * 组内每一张卡（思考条 / 工具卡）**默认收起、可点开**，两个阶段一个口径 —— 组只管
 * 「这一段过程整体露不露」，细看哪一步交给用户自己点（不做嵌套自动展开）。
 *
 * 「最后一段正文」由 `lastTextIndex` 认定（最后一个有内容的 text part）。错误块（`⚠️ ` 前缀）
 * **永不折叠** —— 最新错误可带「重新加载」按钮。用户消息整条原样铺开，不参与折叠。
 *
 * 整轮只有一段正文、没有任何思考 / 工具时没有折叠条（就是一条普通回复）；只调了工具
 * 就收尾时，折叠条就是这条消息的全部内容。
 *
 * ⚠️ 空白文本不算「文本」：模型会在思考 / 工具之间偶发输出纯换行的 text part
 * （实测存量数据里大量「\n\n\n」），它没有可见内容，若不打断会被当成正文渲染成
 * 空白段落，还会把本该连在一起的工具段拆成多个组 —— 分组时直接跳过。
 *
 * ⚠️ 分组前先跑一遍 `coalescePartFragments`：ACP 侧会把思考与正文**交替**流出来，
 * 老数据因此落成一堆几字长的 part —— 直接分组就是十几行「思考过程」+ 被拆碎的段落，
 * 整轮结束后正文还会大部分被收进折叠条。合并只修显示，不动落盘数据。
 */
export interface MessagePartsProps {
  onStopTool?: (toolCallId: string) => void
  onStopTurn?: () => void
  message: AgentChatMessage
  index: number
  /** 消息总条数：`index` 跟它比才知道「是不是最后一条」 */
  total: number
  streaming: boolean
  /** 不传 = 提问卡只读（容器侧） */
  followup?: MessageFollowupBridge
  /**
   * 本会话正在等答复的审批（`pendingConfirms`）。
   *
   * 只用来把对应的工具卡 / 分组抬头标成「等待审批」—— 审批挂起期间工具还没开始
   * 执行，按「有没有结果」推导会得出「执行中」，那是假的（见 `isAwaitingApproval`）。
   * 不传 = 没有审批现场（容器侧 / 子智能体片段）。
   */
  pendingConfirms?: AgentConfirmRequest[]
  /**
   * 「继续」：撞上步数上限的那一轮，正文后面那行提示旁边会有一颗按钮，点它由宿主发一条
   * 新消息把任务续下去。不传 = 只显示提示、不给按钮（容器工作台没有「发消息」的语义）。
   */
  onContinue?: () => void
  /** 会话宿主提供的恢复入口，仅最后一条助手消息的最后一个错误使用。 */
  onReload?: () => void
  reloading?: boolean
  /** 消息 id 在流式结束后会替换；用稳定的消息作用域记住过程组 / 卡片的开合状态。 */
  foldStatePrefix?: string
  /** 这条消息所属会话：自动朗读按会话独立，也用来限定「朗读消息」按钮的停止态。 */
  conversationId?: string
  /** 搜索目标正文临时铺开，不展开思考 / 工具，也不改用户保存的开合状态。 */
  searchPartIndex?: number
}

/**
 * 「这一轮被步数上限截断」的提示行 +「继续」。
 *
 * 为什么必须有它：撞上限的那一轮 `finishReason` 仍是 `done`（它不是错误、也不是用户停的），
 * 以前界面上完全看不出来 —— 用户只看到「工具卡都跑完了，然后没有下文」。这一行是**唯一
 * 的解释**，所以它跟正文同一层级，不收进折叠条（收进去等于让人找不到）。
 *
 * 只在 `stopReason` 存在时出现：老数据没有这个字段，渲染与从前逐字节一致。
 */
function MaxStepsNotice({ steps, onContinue }: { steps?: number; onContinue?: () => void }) {
  const tr = useT()
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border/60 px-2.5 py-1.5 text-xs text-muted-foreground">
      <span>
        {steps
          ? tr('本轮已用满 {n} 步工具上限，自动停止', { n: steps })
          : tr('本轮已用满工具步数上限，自动停止')}
      </span>
      {onContinue ? (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-xs"
          onClick={onContinue}
        >
          {tr('继续')}
        </Button>
      ) : null}
    </div>
  )
}

function MessagePartsInner({
  onStopTool,
  onStopTurn,
  message,
  index,
  total,
  streaming,
  followup,
  pendingConfirms,
  onContinue,
  onReload,
  reloading,
  foldStatePrefix,
  conversationId,
  searchPartIndex
}: MessagePartsProps) {
  // 订阅语言：折叠条摘要（思考 ×N / 工具调用 ×N）在渲染期用 `t()` 算，切语言要跟着变
  const tr = useT()
  const displayPrefs = useMessageDisplayPrefs()
  /**
   * 「只停这一条」的通道（组抬头那颗停止钮用）：store 上的稳定引用，放进依赖不引发重渲。
   *
   * 与工具卡头部 / 输入框上方 chip 是同一个 action —— `stopCommand(toolCallId)` 内部自己
   * 取当前会话在跑那轮的 requestId，服务端只 abort 这一个工具（命令杀进程树 / 抓取 abort /
   * 子智能体 abort 子 run），整轮继续。
   */
  const stopCommand = useAgentStore((s) => s.stopCommand)
  /*
   * 「查看子智能体过程」的**打开通道由会话宿主提供**（`ChatSurface`），不在这里做：
   * 早先这块 state + Dialog 长在本组件里，于是过程面板只能是个弹窗、且存的是
   * 「点开那一刻」的 delegation 快照（运行中打开就冻住）。
   * 现在宿主拿 `toolCallId` 逐帧重取，直接把主会话换成子智能体的消息流。
   */
  const isStreamingLast = streaming && index === total - 1
  // 一轮完成的判据：助手消息且不是「正在流式的末条」。
  // ⚠️ 不能拿 `message.usage` 当完成标记：usage 只在内置 agent 的 finish 帧里有，
  // ACP 的 finish 事件从不带（acp.ts 适配层把 usage 一律丢弃，会话回放同样没有）——
  // 按它判定的话 ACP 会话（Claude Code 等）的轮次永远收不进折叠条。
  // parts 只往当前正在跑的那条占位消息里追加，历史消息都是已终结的轮次，
  // 所以「非流式末条」本身就是完成信号。
  const turnDone = message.role === 'assistant' && !isStreamingLast
  /*
   * 整轮耗时**只在整轮结束后**才报，两个来源（互斥）：
   * - `usage.durationMs`：内置后端正常跑完（服务端采集，含网络与工具耗时）；
   * - `message.durationMs`：没有 `usage` 但知道耗时的轮次 —— ACP 全程如此（它没有 token
   *   用量），内置后端**被中断 / 出错**时也是（那一轮常常一个 usage chunk 都没收到）。
   * 两个都没有才退回计数摘要（`groupHead`），比如 ACP 会话被 `session/load` 重建之后。
   *
   * 流式中不再边走边报「已工作 N 秒」：那个数每秒都在变，占着抬头却什么也没说 ——
   * 用户明确要求「没结束就报最后做的那件事的名字 / 意图，结束了再报耗时」。
   */
  const durationMs = message.usage?.durationMs ?? message.durationMs

  /**
   * 显示用的 parts：把老数据里「思考 / 正文交替流落成的碎片 part」合并回一条思考 + 一条正文
   *（见 `coalescePartFragments`）。只影响这一次渲染，不动 `message` 本身 —— 落盘数据保持原样。
   */
  const display = useMemo(() => coalescePartFragments(message.parts), [message.parts])
  const parts = display.parts
  const textOutputAfter = useMemo(() => textOutputAfterByPart(parts), [parts])
  // 插件工具渲染扩展：预加载本消息用到的插件前端 bundle，并在模块加载后重渲染
  // （`standalone` 独立快照分组依赖插件模块里声明的视图元数据）
  const toolPluginIds = useMemo(
    () => [
      ...new Set(
        parts.flatMap((part) =>
          part.type === 'tool-call' && part.toolPluginId ? [part.toolPluginId] : []
        )
      )
    ],
    [parts]
  )
  useEnsurePluginToolClients(toolPluginIds)
  usePluginToolViewsVersion()
  const isTextSegmentComplete = (partIndex: number): boolean => {
    if (turnDone) return true
    for (let i = partIndex + 1; i < parts.length; i++) {
      if (isBlankPart(parts[i])) continue
      return parts[i]?.type !== 'text'
    }
    return false
  }
  /**
   * 待审批的工具调用 id 集合：只有这些卡要换成「等待审批」。
   * 由 `pendingConfirms` 派生一次，别在每个 part 上线性查数组（一条消息几十个 part）。
   */
  const confirmingToolCallIds = useMemo(
    () =>
      pendingConfirms?.length
        ? new Set(pendingConfirms.map((confirm) => confirm.toolCallId))
        : undefined,
    [pendingConfirms]
  )
  let reloadErrorIndex = -1
  if (onReload && message.role === 'assistant' && index === total - 1) {
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const part = parts[i]
      if (part.type === 'text' && isErrorText(part.text)) {
        reloadErrorIndex = i
        break
      }
    }
  }
  // 插件声明为独立展示的工具（如计划快照）：不进过程分组；具体是哪个工具归插件前端
  const isStandalone = (part: AgentMessagePart) =>
    part.type === 'tool-call' && isStandalonePluginTool(part)
  let lastStandaloneIndex = -1
  const renderPart = (part: AgentMessagePart, partIndex: number): ReactNode => {
    const tcid = part.type === 'tool-call' ? part.toolCallId : undefined
    const followupReq = tcid ? followup?.requests[tcid] : undefined
    /**
     * 补答：这一轮**已经结束**（`turnDone`）、这张卡从没拿到答案、也没有活跃的待答
     * 请求 —— 三种条件同时成立才出现。有活跃请求就是正常待答路径，由服务端回填。
     *
     * 场景：应用退出时那一轮被中止（提问还挂着），重开后工具卡留着 input 但没有答案，
     * 以前只显示「助手的提问（无待作答表单）」，问题等于白问。
     */
    const resumable =
      !followupReq &&
      turnDone &&
      !!followup?.onResume &&
      !(tcid && getResumedFollowup(tcid)) &&
      isUnansweredFollowup(part)
    /** 补答消息的抬头用表单标题（没有就留空，见 `formatFollowupAnswer`） */
    const resumableTitle =
      resumable && part.type === 'tool-call' ? normalizeFollowup(part.input).title : ''
    return (
      <Fragment key={`${message.id}-${partIndex}`}>
        <PartView
        onStopTool={onStopTool}
        onStopTurn={onStopTurn}
        part={part}
        findTextIndex={part.type === 'text' ? partIndex : undefined}
        quoteSelectable={message.role === 'assistant'}
        parseComposerContent={message.role === 'user'}
        onReload={partIndex === reloadErrorIndex ? onReload : undefined}
        reloading={reloading}
        reloadDisabled={streaming}
        // 流式 = 整轮在跑 + 这条是最后一条消息 + 这个 part 是消息的最后一个。
        // 只有 reasoning 消费它（「思考中」的判断依据）。
        streaming={isStreamingLast && partIndex === parts.length - 1}
        turnDone={turnDone}
        foldStateKey={foldStatePrefix ? `${foldStatePrefix}:part:${partIndex}` : undefined}
        // 停止钮的判据：**整条消息在跑**（不要求是最后一个 part）—— 见 PartViewProps.turnLive。
        turnLive={isStreamingLast && (!isStandalone(part) || partIndex === lastStandaloneIndex)}
        followupPending={!!followupReq}
        followupResumable={resumable}
        awaitingApproval={isAwaitingApproval(part, confirmingToolCallIds)}
        onResolveFollowup={
          tcid && followupReq && followup
            ? (answer) => followup.onResolve(tcid, answer)
            : resumable && followup?.onResume
              ? (answer) => {
                  // 跳过 = 什么都不做（补答没有「跳过」的语义，卡片那边也不显示这颗钮）
                  if (!answer) return
                  followup.onResume?.(formatFollowupAnswer(answer, resumableTitle))
                }
              : undefined
        }
        />
        {conversationId && part.type === 'text' && part.text.trim() && (
          <AutoReadAloud
            conversationId={conversationId}
            text={part.text}
            segmentKey={`${message.id}:${partIndex}`}
            complete={isTextSegmentComplete(partIndex)}
            streamingMessage={isStreamingLast}
          />
        )}
      </Fragment>
    )
  }

  const isImage = (part: AgentMessagePart): boolean =>
    part.type === 'file' && part.mediaType.startsWith('image/')

  const imageRunEnd = (start: number): number => {
    let end = start + 1
    while (end < parts.length && isImage(parts[end])) end++
    return end
  }

  const renderImageRun = (start: number, end: number): ReactNode => (
    <div key={`${message.id}-images-${start}`} className={end - start > 1 ? 'message-image-grid' : undefined}>
      {parts.slice(start, end).map((part, offset) => renderPart(part, start + offset))}
    </div>
  )

  /** 用户消息按原顺序铺开，连续的图片附件共用网格。 */
  const renderAll = (): ReactNode => {
    const out: ReactNode[] = []
    for (let partIndex = 0; partIndex < parts.length; partIndex++) {
      const part = parts[partIndex]
      if (isImage(part)) {
        const end = imageRunEnd(partIndex)
        out.push(renderImageRun(partIndex, end))
        partIndex = end - 1
      } else out.push(renderPart(part, partIndex))
    }
    return <MessageImageGallery parts={parts}>{out}</MessageImageGallery>
  }

  // 用户消息：原样铺开 —— 它只有正文，没有任何可折叠的过程
  if (message.role !== 'assistant') return renderAll()

  /**
   * 最后一段有内容的正文的下标：**一轮结束后它留在明面上**，前面各段跟着过程一起收进
   * 折叠条。流式中它只有一个用途 —— 标出「过程段到哪里算落地了」（组抬头的进行中 / 耗时切换）。
   *
   * 一轮里模型常常分几段说话（段与段之间夹着思考 / 工具调用），全铺出来会把结论淹在过程
   * 里。错误块（`⚠️ ` 前缀）不参与竞争：它带着「重新加载」按钮，收进折叠条等于让人找不到
   * 恢复入口 —— 它永远单独铺在明面上（见下面 `foldable` 里的那条早退）。
   */
  let lastTextIndex = -1
  /** 最后一个「有东西」的 part（空白文本不算）：判断哪一段过程是正在跑的尾巴 */
  let lastVisibleIndex = -1
  parts.forEach((part, i) => {
    if (isBlankPart(part)) return
    if (isStandalone(part)) lastStandaloneIndex = i
    lastVisibleIndex = i
    if (part.type === 'text' && part.text.trim() && !isErrorText(part.text)) lastTextIndex = i
  })

  /**
   * 这个 part 要不要收进分组。
   *
   * - `text`：**流式中一段都不收**（正在写的正文必须看得见）；**一轮结束后只留最后一段**
   *   （见 `lastTextIndex`）。
   * - `reasoning` / `tool-call` / `tool-result`：**一律收** —— 流式中也收（抬头是最后那件事的
   *   `intent` / 工具名 + 一行内容，点开才看完整过程），不再有「自动折叠」开关。
   *
   * 没被收的 part 照常铺在消息里，而且**会打断分组**（分组只吃连续的同类 part，
   * 时间线不会被重排）。
   */
  const foldable = (part: AgentMessagePart, partIndex: number): boolean => {
    if (part.type === 'text') {
      if (partIndex === searchPartIndex) return false
      // 错误块永远明面显示（它身上有「重新加载」）
      if (isErrorText(part.text)) return false
      // 流式中每段正文都看得见；一轮结束后只留最后一段
      if (!turnDone) return false
      return partIndex !== lastTextIndex
    }
    if (part.type === 'reasoning') return true
    // 插件声明为独立展示的工具（如计划快照）切开相邻任务，避免再套一层过程折叠。
    if (isStandalone(part)) return false
    if (part.type === 'tool-call' || part.type === 'tool-result') {
      /**
       * ⚠️ 没拿到答案的提问卡**不收进分组**：它是可点的（补答），而分组默认收起
       * —— 藏进去等于让人看不见那张还能答的卡。
       * 补答过之后（`getResumedFollowup` 有值）就变回普通的「已回答」横条，照常折叠。
       */
      if (
        followup?.onResume &&
        isUnansweredFollowup(part) &&
        !(part.type === 'tool-call' && getResumedFollowup(part.toolCallId))
      ) {
        return false
      }
      return true
    }
    return false
  }

  /**
   * 组抬头，两档口径（一行两格：左边名字、右边这一步的内容预览）：
   *
   * - **整轮还没结束**：左格报「最后做的那一件事」—— 工具的 `intent`（没有就工具名）、
   *   思考在跑时是「思考中…」、落地后是「思考过程」。**不报耗时**：那个数每秒都在变，
   *   占着抬头却看不出在干什么。
   * - **整轮结束**：左格报整轮耗时（`durationMs`，见上）；连耗时都拿不到（比如 ACP 会话
   *   被 `session/load` 重建）才退回计数摘要。
   *
   * 右格（`preview`）**只在整轮还没结束时**给：思考的最后一行 / 命令 / 路径 —— 流式中折叠
   * 着也能看出「这一步到底做的什么」，不用点开。整轮结束后抬头已经是一句总结（耗时 /
   * 计数），再把最后那一步的内容挂在右边，等于在总结后面接了个「当时在干什么」的尾巴：
   * 那一步的结果早就写在正文里了，用户要的是这一轮花了多久（用户明确要求）。
   *
   * `active`（抬头扫光 + 预览跟最新字）只在这段**真还在跑**时为真：整轮还在流式、这一段是
   * 最后一段可见内容、尾 part 自己真的在跑（见 `isStepInFlight`，等用户作答的提问卡不算）。
   *
   * `live` 是更宽的一档，只差尾 part 那一条：**这组还是本轮最后一段可见内容**就算。
   * 给展开态的「正在工作」用 —— 工具刚出结果、模型还在生成下一次调用的那几秒，
   * `isStepInFlight` 会翻 false，文案挂在 `active` 上就会来回闪（见 `TurnStepGroup`）。
   */
  const groupHead = (
    steps: { part: AgentMessagePart; partIndex: number }[]
  ): {
    label: string
    active: boolean
    live: boolean
    awaiting?: boolean
    preview?: { text: string; lineKey: number }
    /**
     * 这一段「此刻能就地停掉」时给那一步的 `toolCallId`（`undefined` = 不给停止钮）。
     * 抬头那行本来就写着「现在在干什么」，停止就该在它旁边 —— 见 `TurnStepGroup.onStop`。
     */
    stopToolCallId?: string
  } => {
    const parts = steps.map((step) => step.part)
    const tail = steps[steps.length - 1]
    const live = !turnDone && tail.partIndex === lastVisibleIndex
    /*
     * 尾步在等审批：它不是「在跑」（命令还没起跑），但也不能只报工具名 ——
     * 那和真正执行中长得一样。抬头改报「等待审批 · <这一步要干什么>」，并撤掉扫光 /
     * 竖条（`active` 为 false）；右边的停止钮保留，服务端在挂起期间把它当「按拒绝答复」。
     */
    const tailAwaiting = isAwaitingApproval(tail.part, confirmingToolCallIds)
    const running = live && !tailAwaiting && isStepInFlight(tail.part)
    const preview = turnStepPreview(parts)
    /*
     * 「这一组现在能不能停」的唯一判据，与工具卡头部那颗钮同源（`isStoppableToolRunning`：
      * run_command / web_fetch / 派活工具 `agent-*`，且已拿到完整入参、还没出结果）。
     *
     * 三条同时成立才给：
     * - `isStreamingLast`：历史里因中止 / 断线残留的未结算 part 也停在 `input-available`，
     *   给它们一颗能点的钮是在骗人（点了服务端没有任何可 abort 的对象）；
     * - 尾 part 是 `tool-call`：抬头报的是「最后做的那一件事」，停的也只能是它；
     * - `isStoppableToolRunning`：入参还在流式生成时没有可停的东西 —— 工具卡那颗此时
     *   退回「中止整轮」，组抬头干脆不给（多停一整轮比少给一颗钮的代价大得多）。
     *
     * 组里并行多个工具时只停尾 part：抬头只展示了最后那一个，一颗钮停一个才说得清
     * 「按下它会发生什么」。其它几条要点开组、用各自卡片上的钮。
     */
    const stopToolCallId =
      !turnDone &&
      isStreamingLast &&
      tail.part.type === 'tool-call' &&
      isStoppableToolRunning(tail.part)
        ? tail.part.toolCallId
        : undefined
    if (!turnDone) {
      const activity = turnStepActivity(parts, { active: running })
      return {
        label: tailAwaiting ? `${tr('等待审批')} · ${activity}` : activity,
        active: running,
        live,
        awaiting: tailAwaiting,
        preview,
        stopToolCallId
      }
    }
    // 整轮结束：**不给 preview**（右格留白）—— 抬头这时是一句总结，不是「下一步做什么」。
    // 刻意不写成 `preview: undefined`，省得将来有人以为漏传了。
    if (lastStandaloneIndex >= 0) {
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i].type === 'tool-call') return { label: turnStepActivity([parts[i]]), active: false, live: false }
      }
    }
    const doneLabel = durationMs != null && lastStandaloneIndex < 0 ? workDurationLabel(durationMs) : turnStepSummary(parts)
    return { label: doneLabel, active: false, live: false }
  }

  // 按原始顺序走一遍：连续的「要折叠的」part 各自成组，其余穿插在各组之间
  // （时间线保持原样）。part 保留原始下标 —— key 与 PartView 的接线都靠它保持稳定。
  //
  // 于是同一段代码天然给出两种观感：
  // - **流式中**：正文一段不收，过程段（含最后那段正文之后的尾巴）全部成组 ——
  //   抬头一律是「最后做的那件事 + 它的内容」：
  //   `[跑一下单测 · $ pnpm test] → 正文 → [读取文件 · src/parts.ts] → 正文 → [思考中… · …]`；
  // - **一轮结束**：只有最后一段正文不收，前面所有过程（连同前面各段正文）连成**一个**
  //   折叠条，紧跟着就是那段结论；抬头这时才换成「已工作 N 秒」。
  //
  // 组内每张卡（思考条 / 工具卡）都是**收起且可点开**的，流式中与结束后一个口径：
  // 组只管「这一段过程整体露不露」，细看哪一步由用户自己点。
  const nodes: ReactNode[] = []
  let run: { part: AgentMessagePart; partIndex: number }[] = []
  const flushRun = (): void => {
    if (!run.length) return
    const current = run
    run = []
    const { label, active, live, awaiting, preview, stopToolCallId } = groupHead(current)
    const task = taskProgress(current.map(step => step.part), turnDone)
    const tail = current[current.length - 1].part
    nodes.push(
      <TurnStepGroup
        key={`${message.id}-steps-${current[0].partIndex}`}
        foldStateKey={foldStatePrefix ? `${foldStatePrefix}:group:${current[0].partIndex}` : undefined}
        defaultOpen={displayPrefs.group.defaultOpen}
        turnDone={turnDone}
        textOutputReached={textOutputAfter[current[current.length - 1]!.partIndex]}
        label={label}
        preview={preview}
        active={active || task.running}
        live={live}
        thinking={tail.type === 'reasoning'}
        awaiting={awaiting}
        stepCount={task.total}
        failedCount={task.failedCount}
        tool={tail.type === 'tool-call' || tail.type === 'tool-result' ? tail : undefined}
        // 只停这一段里正在跑的那一步（判据在 `groupHead`），整轮继续
        onStop={stopToolCallId ? () => onStopTool ? onStopTool(stopToolCallId) : void stopCommand(stopToolCallId) : undefined}
      >
        {current.map(({ part: stepPart, partIndex: stepIndex }) => (
          <Fragment key={stepIndex}>
            {renderPart(stepPart, stepIndex)}
          </Fragment>
        ))}
      </TurnStepGroup>
    )
  }
  for (let partIndex = 0; partIndex < parts.length; partIndex++) {
    const part = parts[partIndex]
    if (isBlankPart(part)) continue
    if (foldable(part, partIndex)) {
      run.push({ part, partIndex })
      continue
    }
    flushRun()
    if (isImage(part)) {
      const end = imageRunEnd(partIndex)
      nodes.push(renderImageRun(partIndex, end))
      partIndex = end - 1
    } else nodes.push(renderPart(part, partIndex))
  }
  flushRun()
  const sources = webSourcesOf(parts)
  if (sources.length) nodes.push(<Sources key="sources" sources={sources} />)
  /**
   * 撞步数上限：正文之后补一行「为什么停」+「继续」。
   *
   * 位置在**最后**：这一轮常常连一句正文都没有（工具跑完就被停），提示必须紧跟着过程
   * 折叠条，否则用户看到的就是一片空白。`turnDone` 兜住「还在跑」的那一小段窗口。
   */
  if (turnDone && (message.stopReason === 'tool-loop' || message.stopReason === 'text-loop')) {
    const loop = message.loop
    const reason = message.stopReason === 'text-loop'
      ? tr('模型连续生成重复文本，已停止本轮。')
      : loop && loop.tools.length > 1
        ? tr('工具序列 {tools} 连续重复 {n} 轮且结果相同，已停止本轮。', { tools: loop.tools.join(' → '), n: loop.count })
        : tr('工具 {tool} 连续调用 {n} 次，参数和结果相同，已停止本轮。', { tool: loop?.tools[0] ?? '', n: loop?.count ?? 0 })
    const last = loop?.tools.length === 1
      ? [...message.parts].reverse().find(part => part.type === 'tool-call' && part.toolName === loop.tools[0])
      : undefined
    const input = last?.type === 'tool-call' ? last.input : undefined
    const command = input && typeof input === 'object' && 'command' in input ? input.command : undefined
    nodes.push(
      <div key={`${message.id}-loop`} role="status" className="mt-2 space-y-1 rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">
        <p className="text-foreground">{reason}</p>
        {loop?.tools.length === 1 && typeof command === 'string' && (
          <code className="block break-all">{command.length > 240 ? `${command.slice(0, 240)}…` : command}</code>
        )}
        <p>{tr('发送新指示即可继续。可在「AI 通用 → 执行与工具」调整防循环设置。')}</p>
      </div>
    )
  }
  if (turnDone && message.stopReason === 'max-steps') {
    nodes.push(
      <MaxStepsNotice
        key={`${message.id}-max-steps`}
        steps={message.steps}
        onContinue={onContinue}
      />
    )
  }

  return <MessageImageGallery parts={parts}>{nodes}</MessageImageGallery>
}

/**
 * 一条消息的 parts 渲染（**带 memo**）。
 *
 * ⚠️ **为什么必须 memo**：流式期间每一批帧都会让整棵消息列表重渲（见 `lib/frame-batch.ts`
 * 的说明）。没有 memo 时，一条 200 条消息的历史每帧都要把**全部** parts 重新 render 一遍
 * —— 老消息的内容根本没变，全是白做的。memo 之后只有「引用变了的那条」（也就是正在
 * 流式的末条）会真的重渲，其余直接跳过。
 *
 * **为什么用自定义比较器**：`followup` 是调用方内联的对象字面量，每次渲染都是新引用
 * （见 `ChatPanel` 的 `<MessageList followup={{...}}>`）。逐字段浅比会永远判定「变了」，
 * memo 就白加了。这里只比它真正影响渲染的那一项：
 * - `requests` 是 store 里的对象（`app.followupRequests`），没变就是同一引用；
 * - `onResolve` 是 `(id, ans) => void app.resolveFollowup(...)`，闭包内部读的是 store
 *   **最新**值，引用变化不需要重渲。
 *
 * 其余依赖（`message` / `index` / `total` / `streaming`）都是「老消息引用不变、
 * 末条引用必变」的形状，逐项比即可。
 *
 * `onResume`（补答通道）只比**有没有**：它决定「没拿到答案的提问卡能不能补答」，
 * 而它本身同样是个内联箭头函数（闭包读 store 最新值），引用变化不需要重渲。
 *
 * `onContinue`（撞步数上限后的「继续」）同理**不参与比较**：它只在那条消息带
 * `stopReason` 时被用到，而 `message` 本身就是逐引用比的 —— 内容没变就不需要重渲。
 */
export const MessageParts = memo(
  MessagePartsInner,
  (prev, next) =>
    prev.message === next.message &&
    prev.onStopTool === next.onStopTool &&
    prev.onStopTurn === next.onStopTurn &&
    prev.onReload === next.onReload &&
    prev.reloading === next.reloading &&
    prev.index === next.index &&
    prev.total === next.total &&
    prev.streaming === next.streaming &&
    prev.foldStatePrefix === next.foldStatePrefix &&
    prev.conversationId === next.conversationId &&
    prev.searchPartIndex === next.searchPartIndex &&
    prev.pendingConfirms === next.pendingConfirms &&
    prev.followup?.requests === next.followup?.requests &&
    !!prev.followup?.onResume === !!next.followup?.onResume
)

/**
 * 删除消息的两种范围：`single` = 只删本条，`from` = 本条及其后的全部消息。
 * 「是否连同之后的消息一起删」由用户在行内确认条上现选。
 */
export type DeleteMessageMode = 'single' | 'from'

/**
 * 消息条上的操作按钮（复制 / 回到上一条用户消息 / 编辑 / 删除）。
 *
 * 位置跟着消息自己的那一侧站：用户消息靠右（`self-end`），AI 消息靠左（`self-start`）——
 * `Message` 是纵向 flex，横向对齐就看 `self-*`。
 * 外观上**不要边框 / 背景 / 阴影**：平时隐形，hover 消息或点了操作才浮现，只有按钮自己有 hover 底色。
 *
 * ⚠️ **流式输出的最后一条助手消息**上它只用来**占位**（用户要求：跑着时不挂可交互的按钮，
 * 见 `MessageList` 里的判断）——`MessageList` 把真行渲染在一个 `invisible` + `pointer-events-none`
 * 的壳里，高度逐像素一致但既看不见也点不到。光靠行自己的 `opacity-0` 挡不住：那个还能被
 * `group-hover` 翻出来，鼠标一扫就露出来了。占位是为了「结束那一帧」不凭空长出一行把正文顶上去。
 *
 * 正在编辑重发的那条消息也**不渲染**它（见 `ChatPanel` 的 `renderActions`）：编辑态的标识
 * 由「输入框上方的编辑条 + 消息上的描边」两处负责，操作行再杵在这儿只会多一个能点的入口
 * （再点一次「编辑」毫无意义，而「删除」正对着要重发的内容，很容易误点）。
 */
export function MessageActionRow({
  message,
  conversationId,
  deleteCount,
  onEdit,
  onRetry,
  onDelete,
  onFork,
  usageSlot,
  onBackToPreviousUser
}: {
  message: AgentChatMessage
  /** 这条消息所属会话；自动朗读状态按会话隔离 */
  conversationId?: string
  /** 含本条在内、会被一起删掉的消息条数 */
  deleteCount: number
  /** 不传 = 不渲染「编辑并重发」（容器侧改不了历史消息） */
  onEdit?: () => void
  /**
   * 不传 = 不渲染「重试」（同样只在能改历史的宿主里给）。
   *
   * 语义就是「编辑 → 一个字不改 → 发送」：以这条为起点删掉本条及其后的消息，再按原样
   * 发一轮。调用方负责把原文与附件原样递回去（这里不碰消息内容）。
   *
   * 摆在「编辑」**左边**：两者是同一件事的两个入口，重试是「不改就发」的那一个，
   * 更常用，也就在更靠外侧、更容易点到。
   *
   * ⚠️ 会**不可逆地删掉后续历史**（与编辑重发同一条路），所以只在会话没在跑、没在删
   * 的时候由调用方给这个回调 —— 别在这里判，这里不需要知道会话状态。
   */
  onRetry?: () => void
  /** 不传 = 不渲染「删除」（容器侧改不了历史消息） */
  onDelete?: (mode: DeleteMessageMode) => void
  /** 不传 = 不渲染「从此签出」（会话分叉：以这条消息为终点开一个分支会话） */
  onFork?: () => void
  /**
   * 「本轮用量」那颗图标（**渲染在这一排的最前面**，在「复制」之前）。
   *
   * 由调用方喂节点而不是在这里判 message：用量的数据来源与判据（内置 agent 看
   * `message.usage`、ACP 没有）都在 `ChatPanel` 那边，这里只负责「摆在复制左边、
   * 跟着这一排一起显隐」这一件事。不传就不渲染。
   */
  usageSlot?: ReactNode
  /**
   * 「返回到上一条用户消息」：把这轮提问滚回视野（**只导航，不动历史**）。
   *
   * 只在**助手消息**上渲染 —— 用户消息自己就是那条「上一条」，没有可回的地方。
   * 滚动与「展开被窗口裁掉的历史」都由 `MessageList` 的 `jumpToMessage` 负责（它拿着
   * 滚动容器与 `visibleCount`），这里只负责摆一颗钮；不传就不渲染（前面没有用户消息 /
   * 宿主不支持跳转）。
   */
  onBackToPreviousUser?: () => void
}) {
  const tr = useT()
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const copy = (): void => {
    // 复制给的是**看得懂的那一版**：点名链接还原成 `@路径`（与界面一致）
    const text = plainTextOfComposer(textOf(message))
    /**
     * 带图的消息额外写一份 HTML：纯文本里没有图，只写文本的话复制完再粘进输入框图就丢了。
     * 只有文字时仍走纯文本那条（少一次富文本写入，也不碰浏览器对 HTML 剪贴板的权限）。
     */
    const hasImage = message.parts.some(
      (part) => part.type === 'file' && part.mediaType.startsWith('image/')
    )
    const html = hasImage ? clipboardHtmlOf(message) : ''
    if (!text && !html) return
    void (html ? writeClipboardRich({ text, html }) : writeClipboard(text)).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    })
  }

  const showActions = copied

  /** 行内小按钮：无边框，只有 hover 底色 */
  const actionButton =
    'rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground'

  /*
   * 这一排里那格时刻。**位置左右不对称**，跟着角色走：
   *
   * - 用户消息：整排靠右（`self-end`），时间放在**按钮左边** —— 再往右就顶到消息区的
   *   右边距了，而左边还有富余；
   * - 助手消息：整排靠左（`self-start`），时间放在**按钮右边**。
   *
   * 语义上：
   * - 用户消息：**发送时间**（`createdAt` 就是发出去的那一刻）；
   * - 助手消息：**这一轮的结束时间** —— 服务端是整轮跑完才落盘，`createdAt` 取的就是
   *   收尾那一刻的 `Date.now()`（见 `chat-turn.ts` 的 `persistAssistantMessage`）。
   *   流式期间那条占位消息的 `createdAt` 是「开始」语义，但它不会渲染这一排
   *   （`MessageList` 统一不给流式末条挂操作行），所以这里不会先显示开始时间再跳成结束时间。
   *
   * 取不到就整格不渲染：ACP 会话没有可用时间戳（`acp.ts` 回放时给全体消息打同一个
   * `now`），不过那边走的是 `CopyOnlyActions`，压根到不了这一行。
   */
  const stamp = formatMessageTime(message.createdAt)
  const stampNode = stamp ? (
    <span
      title={tr(message.role === 'user' ? '发送时间 {time}' : '结束时间 {time}', {
        time: formatMessageTimeExact(message.createdAt)
      })}
      // `tabular-nums` 让 1 和 8 一样宽，显隐切换时不抖
      className="px-1 text-xs text-muted-foreground tabular-nums"
    >
      {stamp}
    </span>
  ) : null

  return (
    <div
      className={cn(
        'flex items-center gap-0.5 rounded-md px-0.5 py-0.5 transition-opacity max-md:opacity-100 focus-within:opacity-100 [&:has([data-reading=true])]:opacity-100',
        message.role === 'user' ? 'self-end' : 'self-start',
        showActions ? '' : 'opacity-0 md:group-hover:opacity-100'
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {/* 用户消息的时刻在**按钮左边**（这一排靠右，右边再放就顶到边距了）；
          助手消息留在末尾，见下方 */}
      {message.role === 'user' ? stampNode : null}

      {/* 「本轮用量」在前：它是**读数**，复制 / 编辑 / 删除是**动作** —— 读在动之前 */}
      {usageSlot}

      <button
        type="button"
        title={copied ? tr('已复制') : tr('复制消息')}
        aria-label={tr('复制消息')}
        onClick={copy}
        className={actionButton}
      >
        {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
      </button>

      {message.role === 'assistant' && <MessageReadAloudButton message={message} conversationId={conversationId} />}

      {/* 「返回到上一条用户消息」：读完一段长回答后回头看一眼问的是什么。
          只导航、不动历史；`ArrowUp` 表示往上滚，与右侧目录的跳转是同一件事的两个入口。 */}
      {message.role === 'assistant' && onBackToPreviousUser && (
        <button
          type="button"
          title={tr('返回到上一条用户消息')}
          aria-label={tr('返回到上一条用户消息')}
          onClick={onBackToPreviousUser}
          className={actionButton}
        >
          <ArrowUp className="size-4" />
        </button>
      )}

      {onFork && (
        <button
          type="button"
          title={tr('从此签出：以这条消息为终点创建分支会话（历史到这里为止，两边各自独立）')}
          aria-label={tr('从此签出')}
          onClick={onFork}
          className={actionButton}
        >
          <GitBranch className="size-4" />
        </button>
      )}

      {/* 重试在编辑**左边**：两者同一件事，「不改就发」更常用（见 onRetry 的注释） */}
      {message.role === 'user' && onRetry && (
        <button
          type="button"
          title={tr('重试这条：不修改内容，直接以它为起点重新发送（会删掉它之后的消息）')}
          aria-label={tr('重试这条消息')}
          onClick={onRetry}
          className={actionButton}
        >
          <RotateCw className="size-4" />
        </button>
      )}

      {message.role === 'user' && onEdit && (
        <button
          type="button"
          title={tr('编辑并重新发送')}
          aria-label={tr('编辑并重新发送')}
          onClick={onEdit}
          className={actionButton}
        >
          <Pencil className="size-4" />
        </button>
      )}

      {!onDelete ? null : (
        <>
          <button
            type="button"
            title={tr('删除这条消息（可选是否连同其后的消息一起删）')}
            aria-label={tr('删除这条消息')}
            onClick={() => setConfirming(true)}
            className={cn(actionButton, 'hover:bg-destructive/10 hover:text-destructive')}
          >
            <Trash2 className="size-4" />
          </button>
          {/*
            二次确认用弹窗，不再在行内展开一排按钮：
            行内确认会把操作行撑宽、把相邻消息挤动，在窄屏上还会盖住正文。
            两个删除范围直接作为弹窗的确认动作 —— 用户点下去要选的本来就是「删多少」。
          */}
          <Dialog open={confirming} onOpenChange={setConfirming}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{tr('删除本条？')}</DialogTitle>
                <DialogDescription>{tr('删除后无法恢复。')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button data-dialog-dismiss="" autoFocus variant="ghost" onClick={() => setConfirming(false)}>
                  {tr('取消')}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => {
                    setConfirming(false)
                    onDelete('single')
                  }}
                >
                  {tr('仅本条')}
                </Button>
                {/* 后面没有消息时「及后续」与「仅本条」等价，不重复给一个入口 */}
                {deleteCount > 1 && (
                  <Button
                    variant="destructive"
                    onClick={() => {
                      setConfirming(false)
                      onDelete('from')
                    }}
                  >
                    {tr('及后续 {count} 条', { count: deleteCount - 1 })}
                  </Button>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}

      {/* 助手消息的时刻压在按钮右侧（整排最后一个）：动作在前、时间在后，
          读起来像「复制完了，这轮是 14:03 收的尾」 */}
      {message.role === 'assistant' ? stampNode : null}
    </div>
  )
}
