/**
 * 消息 part 的增量维护：把一条条流事件折叠进 assistant 消息的 parts 数组。
 *
 * 与桌面端 `app-store.ts` 的 `appendAgentPart` 保持同构（同样的 part 形状、
 * 同样的「tool-result 按 toolCallId 回填到对应 tool-call 上」），
 * 这样同一段历史在三个端渲染出来是一致的。
 */
import type { AgentChatMessage, AgentMessagePart } from '@fizz/workspace/message-types'
import type { AgentStreamEvent } from '@fizz/agent/types'
import { appendPartDelta, foldToolResult, foldCompactionEvent, mergeAcpToolContent, preserveCompactionSummary } from '@fizz/workspace/message-parts'
import { ERROR_TEXT_PREFIX } from '@fizz/workspace/message-types'
import { t } from '@fizz/i18n'
import { toolDisplayOf, toolDisplayAdapterIdOf } from './tool-display-adapters'
import { pluginToolSummaryOf, pluginToolTitleOf } from './plugin-tool-views'

/**
 * 这条文本 part 是不是**一条错误**（见 `ERROR_TEXT_PREFIX` 的注释）。
 *
 * 只用于识别旧数据里落盘的 `⚠️ ` 前缀错误文本（新错误统一走 toast，不再写进 parts）。
 * 渲染层用它保持错误可见，并在最新错误旁提供「重新加载」入口。
 */
export function isErrorText(text: string): boolean {
  return text.trimStart().startsWith(ERROR_TEXT_PREFIX)
}

/** 去掉 `⚠️ ` 前缀后的正文（错误块里单独渲染正文时用；认不出前缀就原样返回） */
export function errorTextBody(text: string): string {
  const trimmed = text.trimStart()
  return trimmed.startsWith(ERROR_TEXT_PREFIX)
    ? trimmed.slice(ERROR_TEXT_PREFIX.length)
    : trimmed
}

/**
 * 这条文本是不是**只有不可见字符**（空白 / 零宽空格这类排版占位）。
 *
 * 为什么要单独认：`trim()` **不把零宽字符当空白** —— `'\u200b'.trim()` 还是它自己。
 * 模型在工具调用之间会吐 `"\n\n"`（`trim()` 能认），ACP 那边还会出现 `"\u200b"`：
 * 渲染成正文就是一个空 `<p>`，照样是 MessageContent 里的一个 flex 子项、照样吃一个
 * `gap-2` —— 用户看到的就是「工具条下面多出一段空白」。
 */
export function isBlankText(text: string): boolean {
  return !text.replace(/[\u200b\u200c\u200d\ufeff]/g, '').trim()
}

/**
 * part 版本：只有 `text` part 才可能是「空正文」，其余类型一律 false。
 *
 * 分组渲染（`message-parts.tsx`）判断一个 part 是否可见、要不要打断连续工具调用时用的
 * 就是这层：工具调用之间夹的零宽 text 会被认成空、跳过，于是一串工具调用收进同一个
 * stepgroup。早先那边本地用 `!text.trim()` 判空、不认零宽，导致纯工具轮被切成多组。
 */
export function isBlankPart(part: AgentMessagePart): boolean {
  return part.type === 'text' && isBlankText(part.text)
}

/**
 * 断点续跑的回滚点：只保留到**最后一个已落定的工具结果**，其后的一律丢掉。
 *
 * 为什么是这个位置：续跑的前提是「上一次尝试已经跑完若干步」，而步与步之间的唯一边界
 * 就是工具结果（`onStepBoundary` 只在这之后被调用）。所以最后一个已落定的工具结果
 * **之前**的内容模型都看得见（断点里就有），必须留着；**之后**的内容属于失败的那一步，
 * 模型会重新生成，留着就会和新增量重复。
 *
 * 一个已落定的工具都没有时返回空数组：那种情况本来就不该有断点（第一步就失败了），
 * 退回「清空重来」是最安全的。
 */
export function truncateToLastSettledTool(parts: AgentMessagePart[]): AgentMessagePart[] {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (!part) continue
    if (part.type === 'tool-call' && part.output !== undefined) return parts.slice(0, i + 1)
  }
  return []
}

/**
 * `liveOutput`（运行中命令的实时输出）的字符上限：超过只保留尾部。
 *
 * `yes` / `find /` / 长构建能把 stdout 刷到几十 MB，而实时输出是**渲染态**
 * （最终内容以 tool-result 为准）—— 为它吃内存不划算。与 tools 层的
 * `MAX_CMD_CAPTURE` 同一思路：防爆，不丢正常命令的输出。
 */
export const MAX_LIVE_OUTPUT = 64_000

/**
 * 把一条流式 chunk 追加进某条流的缓冲，**stderr 行首插入 `[stderr] ` 前缀**。
 *
 * 行首判定（关键消歧）：chunk 是流式增量，一行可能被切成多个 chunk（`err-1` /
 * `\nerr-2\n` / `err-3`）—— 前缀必须只出现在「这一行的第一个非空字符」前，
 * 否则半行一个前缀。空行不插（避免满屏空 `[stderr]`）。
 */
export function appendStreamChunk(
  buf: string,
  stream: 'stdout' | 'stderr',
  chunk: string
): string {
  if (stream === 'stdout') return buf + chunk
  // 行首 = 缓冲为空或以 \n 结尾
  let atLineStart = buf.length === 0 || buf.endsWith('\n')
  let out = buf
  for (let i = 0; i < chunk.length; i += 1) {
    const ch = chunk[i]
    if (atLineStart && ch !== '\n' && stream === 'stderr') out += '[stderr] '
    out += ch
    atLineStart = ch === '\n'
  }
  return out
}

/**
 * 老数据的「碎片 parts」收敛成「一条思考 + 一条正文」。
 *
 * 只修显示、不改落盘数据：本仓的 ACP 适配层（以及部分网关）会把思考与正文**交替**流出来
 * —— `[思考两字][正文三字][思考两字]…`。早先的增量合并只认「最后一条」，那种一轮就落成
 * 十几条几字长的 part；渲染端按「连续的同类 part 成组」画，于是表现为：流式中每段思考各成
 * 一个「思考过程」分组、一段话被拆成十几个段落，整轮结束后除最后那一小段正文，其余全被
 * 收进折叠条（正文等于被藏了）。
 *
 * 合并口径与流式时**完全一样**（同一个 `appendPartDelta`，工具调用是边界），所以新老数据
 * 在这里收敛到同一个形状。
 *
 * 返回的 `originIndex` 是「新下标 → 原下标」：合并会改变下标，调用方要靠它换算。
 */
export function coalescePartFragments(parts: AgentMessagePart[]): {
  parts: AgentMessagePart[]
  originIndex: number[]
} {
  const out: AgentMessagePart[] = []
  const originIndex: number[] = []
  parts.forEach((part, index) => {
    if (part.type !== 'text' && part.type !== 'reasoning') {
      out.push(part)
      originIndex.push(index)
      return
    }
    const before = out.length
    appendPartDelta(out, part.type, part.text)
    // 空字符串的 text part 不会新建 part（`appendPartDelta` 直接跳过），也就没有自己的下标
    if (out.length > before) originIndex.push(index)
  })
  return { parts: out, originIndex }
}

/** 往 parts 尾部追加一个流事件（返回新数组，供 React 状态更新用） */
const requestCheckpoints = new WeakMap<AgentMessagePart[], AgentMessagePart[]>()

export function applyEvent(parts: AgentMessagePart[], event: AgentStreamEvent): AgentMessagePart[] {
  const checkpoint = event.type === 'request-start' ? structuredClone(parts) : requestCheckpoints.get(parts)
  const next = event.type === 'request-start' ? [...parts]
    : event.type === 'retry' && checkpoint ? structuredClone(checkpoint) : applyContentEvent(parts, event)
  if (checkpoint) requestCheckpoints.set(next, checkpoint)
  return next
}

function applyContentEvent(parts: AgentMessagePart[], event: AgentStreamEvent): AgentMessagePart[] {
  const next = [...parts]

  switch (event.type) {
    case 'compaction-delta':
    case 'compaction-abort':
    case 'compaction-end': {
      foldCompactionEvent(next, event)
      return next
    }
    case 'text-delta': {
      // 合并口径与落盘同源（`appendPartDelta`）：思考与正文交替流时不拆成一堆碎片
      appendPartDelta(next, 'text', event.delta)
      return next
    }
    case 'reasoning-delta': {
      appendPartDelta(next, 'reasoning', event.delta)
      return next
    }
    case 'file-part': {
      // agent 回传的图片（ACP 多模态输出）：整块追加，与用户附件同形，
      // 渲染端复用 `FilePartView`（缩略图 / 点开大图 / 下载都白拿）
      next.push({ type: 'file', name: event.name, mediaType: event.mediaType, url: event.url })
      return next
    }
    case 'tool-call-delta': {
      // 入参还在生成：卡片先建出来（工具名可能还没给），文本持续往里攒。
      // 完整 tool-call 到达时用 input 覆盖并丢掉 inputText（见下面的收口）。
      const index = next.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
      if (index === -1) {
        next.push({
          type: 'tool-call',
          toolCallId: event.toolCallId,
          // 增量帧常常没带工具名：空串由 toolCardTitle 兜底成「工具调用」，后到再补
          toolName: event.toolName ?? '',
          input: null,
          ...(event.toolAdapterId ? { toolAdapterId: event.toolAdapterId } : {}),
          ...(event.toolAdapterProfile ? { toolAdapterProfile: event.toolAdapterProfile } : {}),
          inputText: event.inputTextDelta,
          ...(event.label ? { label: event.label } : {}),
          ...(event.toolLabel ? { toolLabel: event.toolLabel } : {}),
          ...(event.toolIcon ? { toolIcon: event.toolIcon } : {}),
          ...(event.toolPluginId ? { toolPluginId: event.toolPluginId } : {})
        })
        return next
      }
      const call = next[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      next[index] = {
        ...call,
        toolName: call.toolName && call.toolName !== 'tool' ? call.toolName : (event.toolName ?? call.toolName),
        ...(event.toolAdapterId || call.toolAdapterId
          ? { toolAdapterId: event.toolAdapterId ?? call.toolAdapterId }
          : {}),
        ...(event.toolAdapterProfile || call.toolAdapterProfile
          ? { toolAdapterProfile: event.toolAdapterProfile ?? call.toolAdapterProfile }
          : {}),
        inputText: (call.inputText ?? '') + event.inputTextDelta,
        // 步骤标题可能每一帧都在变（模型还没写完整句）：有就给最新的
        ...(event.label ? { label: event.label } : {}),
        ...(event.toolLabel || call.toolLabel ? { toolLabel: event.toolLabel ?? call.toolLabel } : {}),
        ...(event.toolIcon || call.toolIcon ? { toolIcon: event.toolIcon ?? call.toolIcon } : {}),
        ...(event.toolPluginId || call.toolPluginId
          ? { toolPluginId: event.toolPluginId ?? call.toolPluginId }
          : {})
      }
      return next
    }
    case 'tool-output-delta': {
      // 命令执行期间的 stdout / stderr 实时增量：折叠进**同 id tool-call** 的
      // `liveOutput`（流式期字段，与 inputText / subagentText 同性质）。
      // 找不到对应 tool-call（上游没先发它）就忽略 —— tool-call 一定会先到，
      // 丢几帧增量只是少看一段过程，完整输出仍以 tool-result 为准。
      const index = next.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
      if (index === -1) return next
      const call = next[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      const prev = call.liveOutput ?? { stdout: '', stderr: '' }
      let nextStdout = prev.stdout
      let nextStderr = prev.stderr
      if (event.stream === 'stdout') nextStdout = appendStreamChunk(prev.stdout, 'stdout', event.delta)
      else nextStderr = appendStreamChunk(prev.stderr, 'stderr', event.delta)
      // 防爆：两条流各自只留尾部（见 MAX_LIVE_OUTPUT）
      if (nextStdout.length > MAX_LIVE_OUTPUT) nextStdout = nextStdout.slice(-MAX_LIVE_OUTPUT)
      if (nextStderr.length > MAX_LIVE_OUTPUT) nextStderr = nextStderr.slice(-MAX_LIVE_OUTPUT)
      next[index] = { ...call, liveOutput: { stdout: nextStdout, stderr: nextStderr } } as AgentMessagePart
      return next
    }
    case 'subagent-start': {
      // 派活开跑：在派活卡（`agent-<id>` 那张）上建一份**过程记录**。找不到卡就忽略
      // —— 父侧 tool-call 一定会先到（引擎先发 tool-call 再开始派）。
      const index = next.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
      if (index === -1) return next
      const call = next[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      next[index] = {
        ...call,
        delegation: {
          subagentId: event.subagentId,
          ...(event.name ? { name: event.name } : {}),
          task: event.task,
          parts: [],
          status: 'running',
          startedAt: Date.now()
        }
      } as AgentMessagePart
      return next
    }

    case 'subagent-event': {
      const index = next.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
      if (index === -1) return next
      const call = next[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      const inner = event.event
      /**
       * 两件事一起做，互不替代：
       * 1. 折叠进 `delegation.parts` —— **递归调用本函数**，子智能体的消息因此和主任务
       *    同一套形状（面板里直接交给 `MessageParts` 渲染）；
       * 2. 维护派活卡上那行轻量进度（`subagentText` / `subagentTool`），没有它时
       *    收起状态的卡片没有任何动静，看起来像卡死。
       *
       * `delegation` 可能还没有（start 帧丢了）：那种情况只做第 2 件，不建空记录 ——
       * 一条没有 subagentId / task 的记录进了历史反而更难看懂。
       */
      const nextDelegationParts = call.delegation
        ? applyEvent(call.delegation.parts, inner)
        : undefined
      const retryTools = inner.type === 'retry' && nextDelegationParts
        ? nextDelegationParts.filter((part) => part.type === 'tool-call')
        : []
      const retryLastTool = retryTools.at(-1)
      const patched: AgentMessagePart = {
        ...call,
        ...(call.delegation && nextDelegationParts
          ? { delegation: { ...call.delegation, parts: nextDelegationParts } }
          : {}),
        ...(inner.type === 'text-delta'
          ? { subagentText: (call.subagentText ?? '') + inner.delta }
          : inner.type === 'retry' && nextDelegationParts
            // 重试回滚了失败尝试的 delegation.parts，卡片上的进度摘要与工具计数也要跟着回滚
            ? {
                subagentText: nextDelegationParts
                  .flatMap((part) => (part.type === 'text' ? [part.text] : []))
                  .join(''),
                subagentTool: retryLastTool?.toolName,
                subagentToolCount: retryTools.length,
                subagentToolId: retryLastTool?.toolCallId
              }
            : {}),
        ...(inner.type === 'tool-call'
          ? {
              subagentTool: inner.toolName,
              subagentToolCount: (call.subagentToolCount ?? 0) + 1,
              subagentToolId: inner.toolCallId
            }
          : {})
      }
      next[index] = patched
      return next
    }

    case 'subagent-end': {
      const index = next.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
      if (index === -1) return next
      const call = next[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      if (!call.delegation) return next
      next[index] = {
        ...call,
        delegation: {
          ...call.delegation,
          status: event.status,
          ...(event.taskId ? { backgroundTaskId: event.taskId } : {}),
          // 后台收场的结论正文（过程事件也会折叠进 parts；这一格保留给任务结果 / 旧数据兜底）
          ...(event.result !== undefined ? { result: event.result } : {}),
          // 派活方给的耗时更准（它包住的是子 run 自己的起止），拿不到才用本地时间戳
          endedAt: call.delegation.startedAt + (event.durationMs ?? Date.now() - call.delegation.startedAt)
        }
      } as AgentMessagePart
      return next
    }

    case 'tool-call': {
      // 同一个 toolCallId 可能来多次（ACP agent 的入参先发一半、后面补全）：
      // 按 id 合并入参，不要多出一张卡
      const index = next.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
      if (index === -1) {
        next.push({
          type: 'tool-call',
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          input: event.input,
          ...(event.toolAdapterId ? { toolAdapterId: event.toolAdapterId } : {}),
          ...(event.toolAdapterProfile ? { toolAdapterProfile: event.toolAdapterProfile } : {}),
          ...(event.acpKind ? { acpKind: event.acpKind } : {}),
          ...(event.acpContent ? { acpContent: event.acpContent } : {}),
          ...(event.title ? { title: event.title } : {}),
          ...(event.label ? { label: event.label } : {}),
          ...(event.toolLabel ? { toolLabel: event.toolLabel } : {}),
          ...(event.toolIcon ? { toolIcon: event.toolIcon } : {}),
          ...(event.toolPluginId ? { toolPluginId: event.toolPluginId } : {})
        })
        return next
      }
      const call = next[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      // 收口：完整入参到了，流式期攒的半成品入参文本作废（它只喂渲染，不进历史）。
      // 用解构丢字段而不是置 undefined —— `exactOptionalPropertyTypes` 下后者过不了类型。
      // ⚠️ `liveOutput`（实时输出）与 `subagentText` 同理**必须保留**：命令可能还在跑
      // （工具卡上「实时输出中」那一块），跟着 inputText 一起丢会让它突然消失。
      const { inputText: _streamed, ...settled } = call
      const acpContent = mergeAcpToolContent(call.acpContent, event.acpContent)
      next[index] = {
        ...settled,
        toolName: call.toolName && call.toolName !== 'tool' ? call.toolName : event.toolName,
        input: { ...(call.input ?? {}), ...(event.input ?? {}) },
        ...(event.toolAdapterId || call.toolAdapterId
          ? { toolAdapterId: event.toolAdapterId ?? call.toolAdapterId }
          : {}),
        ...(event.toolAdapterProfile || call.toolAdapterProfile
          ? { toolAdapterProfile: event.toolAdapterProfile ?? call.toolAdapterProfile }
          : {}),
        // ⚠️ `subagentText`（子 agent 的文本增量）要留着：派活的完整 tool-call
        // 到达得比流式增量晚，跟着 inputText 一起丢掉的话，卡片刚攒起来的内容
        // 会在「派活结束」那一瞬间被清空。它在下面一并被压缩成结果。
        ...(call.subagentText ? { subagentText: call.subagentText } : {}),
        // ACP 的种类 / 展示内容：kind 后到覆盖；content 走 mergeAcpToolContent ——
        // 完成时的结果文本不能把前面已经收到的 diff 顶掉（见那个函数的注释）
        ...(event.acpKind || call.acpKind ? { acpKind: event.acpKind ?? call.acpKind } : {}),
        ...(acpContent ? { acpContent } : {}),
        // agent 的展示标题单独存：它不是工具名，后到的覆盖
        ...(event.title || call.title ? { title: event.title ?? call.title } : {}),
        // 步骤标题（插件 `tool:annotate`）：后到的覆盖
        ...(event.label || call.label ? { label: event.label ?? call.label } : {}),
        ...(event.toolLabel || call.toolLabel ? { toolLabel: event.toolLabel ?? call.toolLabel } : {}),
        ...(event.toolIcon || call.toolIcon ? { toolIcon: event.toolIcon ?? call.toolIcon } : {}),
        ...(event.toolPluginId || call.toolPluginId
          ? { toolPluginId: event.toolPluginId ?? call.toolPluginId }
          : {})
      } as AgentMessagePart
      return next    }
    case 'tool-result': {
      foldToolResult(next, event)
      return next
    }
    case 'error':
      /**
       * 错误不是对话内容：流式期由 run-loop 转成全局 toast（`setError`），这里不再写成
       * `⚠️ ` 文本 part。写成 part 会把它留在消息列表最下、刷新后仍在，还会被当成助手正文
       * 进模型上下文。历史里已有的 `⚠️ ` part（旧数据）仍由 `isErrorText` 识别并原样渲染。
       */
      return next
    case 'retry':
      // 两种重试对渲染的要求不同：
      // - 整轮重来：丢掉这一次尝试已渲染的全部输出（避免正文重复）；
      // - 断点续跑（`resume`）：模型接着失败的那一步跑，已完成的步骤它看得见 —— 全清会
      //   和上下文对不上，只回滚到最后一个已落定的工具结果。
      // 重试提示本身不是内容增量，由 handleFrame 路由到单独 state（见 conversation.ts）。
      return preserveCompactionSummary(next, event.resume ? truncateToLastSettledTool(next) : [])
    case 'finish':
      return next
    // context-usage 不是内容：它是 agent 报的上下文占用快照，
    // 由 handleFrame 挂到消息的 `contextUsage` 字段上，parts 里不留痕。
    case 'request-start':
    case 'context-usage':
      return next
    // user-injected 也不是内容增量：它携带一条**完整的** user 消息，由 handleFrame
    // 把 live 助手消息拆成两段、把它插进中间（见 conversation.ts）。parts 不动。
    case 'user-injected':
      return next
    /**
     * ⚠️ 运行期兜底，**不能删**（它同时也是「不无限重连」的兜底）。
     *
     * 这个 switch 在**类型**上是穷尽的，但线上真的会收到本端不认识的事件类型（服务端 /
     * 客户端版本错位、上游新增事件、ACP 的 sessionUpdate 变化）。没有这一条时函数会
     * 走到末尾返回 `undefined`，`parts` 当场变成 `undefined`：表面看只是这一帧没内容，
     * 但**下一帧**开头 `const next = [...parts]` 会直接抛
     * `TypeError: undefined is not iterable`。
     *
     * 那个异常会穿出 `readSseFrames` 的 for-await，被 `attachRun` 当成「连接断了」：
     * 弹「连接中断，正在自动重连」→ 重连时从帧日志**头部回放** → 同一帧再炸一次 →
     * 无限重连（重连循环没有次数上限）。所以这里必须返回一个数组。
     */
    default: {
      /**
       * 下面这行是**编译期**的穷尽性守卫：新增事件类型忘了加 case 时，`event` 不再被
       * 收窄成 `never`，这行会直接报错 —— 有了运行期兜底也不该让类型检查变松。
       */
      const _exhaustive: never = event
      void _exhaustive
      console.warn('[parts] 收到未知的流事件类型，已忽略：', (event as { type?: unknown }).type)
      return next
    }
  }
}

/** tool-call part 的执行状态 → ai-elements 的 ToolHeader 用的 state */
export function toolState(part: AgentMessagePart): {
  state: 'input-streaming' | 'input-available' | 'output-available' | 'output-error'
  hasOutput: boolean
  output: unknown
  isError: boolean
  /** 入参正在流式生成（攒着 inputText，还没收到完整 tool-call） */
  streamingInput: boolean
} {
  if (part.type !== 'tool-call') {
    return {
      state: 'input-available',
      hasOutput: false,
      output: undefined,
      isError: false,
      streamingInput: false
    }
  }
  // tool-result 会被回填到对应的 tool-call 上（见 applyEvent），所以这里按「有没有 output」判断
  const output = part.output
  const isError = part.isError === true
  const hasOutput = output !== undefined
  // 「入参正在流式生成」= 这个 part 上攒着 inputText —— 允许它是空串：
  // 上游「开始生成入参」那一帧只有工具名、还没有内容（见 agent.ts 的 streaming-start），
  // 那一刻就该进入流式态（卡片标题已是真实工具名），只是内容区还没东西可展开。
  const inputText = (part as { inputText?: unknown }).inputText
  const streamingInput = typeof inputText === 'string'
  return {
    state: hasOutput
      ? isError
        ? 'output-error'
        : 'output-available'
      : streamingInput
        ? 'input-streaming'
        : 'input-available',
    hasOutput,
    output,
    isError,
    streamingInput
  }
}

/**
 * 这条 part 是不是「**run_command 正在跑**」（命令已启动、还没有结果）。
 *
 * 实时输出区的开关，也是卡片头部停止钮「只停这一条命令」还是「中止整轮」的分流判据
 * （见 PartView 的 `onStop`）。判据刻意**不看 `liveOutput`**：
 *
 * `liveOutput` 是「第一段 stdout/stderr 到达」时才被创建出来的流式字段
 * （见 `applyEvent` 的 `tool-output-delta` 分支，`call.liveOutput ?? {stdout:'',stderr:''}`）。
 * 拿它当判据会把「**在跑但什么都不吐**」的命令漏掉 —— `sleep 30`、长编译、
 * 拷文件、等网络都是这样：整张卡退化成只有一行头部（展开箭头在未结算态
 * `input-available` 是 **disabled** 的，见 ToolHeader 的 `isSettled`），
 * 用户点不开内容区，也就摸不到原先挂在内容区里的停止钮，只能干等它自己结束。
 * 头部那颗停止钮（不依赖内容区，未结算态照样可点）正是为此补上的。
 *
 * 所以只看三件事：是 run_command、结果还没到、入参已定型
 * （`input-streaming` 时命令还没开始跑，该走「正在写入参」那个预览）。
 */
export function isCommandRunning(part: AgentMessagePart): boolean {
  return part.type === 'tool-call' && part.toolName === 'run_command' && isStoppableToolRunning(part)
}

/**
 * 卡片头部那颗「停止」钮**按条生效**的工具。
 *
 * 停止入口本来就是通用的（`POST /api/chat/command/stop` 只认 `requestId + toolCallId`，
 * 服务端按 toolCallId 查 run 的停止表），所以新增一个可停工具只要**名字加进来 +
 * 工具自己在执行期登记 stop**，不需要新接口、也不需要新按钮。
 *
 * 目前三类：
 * - `run_command`：杀那一棵进程树；
 * - `web_fetch`：abort 这一次抓取（抓境外站点动辄等 30s，不该为它废掉整轮）；
 * - 派活工具 `agent-<id>`：abort 这一个子 run（见 `isStoppableTool` 的说明）。
 */
const STOPPABLE_TOOLS: ReadonlySet<string> = new Set(['run_command', 'web_fetch'])

/**
 * 派活工具（`agent-<id>`）也支持单条停止 —— 前缀判定，**不要**把 id 一个个塞进
 * `STOPPABLE_TOOLS`：`SubagentId` 是开放集合（新增见 contracts 的 `SUBAGENT_META`），
 * 漏写一个就变成「那个子智能体没有停止钮」，而且没有任何地方会报错。
 *
 * 服务端那边派活工具同样把 stop 登记进 run 的停止表（见 `subagents.ts` 的
 * `commandStops`），所以这里放行就是「点了真的能停」。
 */
export function isStoppableTool(part: ToolCallPart): boolean {
  // ACP 也可能上报同名工具，但外部执行的调用没有登记在宿主的单条停止表里。
  return toolDisplayAdapterIdOf(part) === 'builtin' &&
    (STOPPABLE_TOOLS.has(part.toolName) || part.toolName.startsWith('agent-'))
}

/**
 * 这条工具调用是不是正在**等用户审批**（confirm 档下审批卡已挂起、工具还没开始执行）。
 *
 * 判据只有「审批表里有没有同 `toolCallId` 的一条」——不看工具名，也不看有没有 output：
 * 审批挂起期间工具本来就没有结果，`toolState` 会把它算成 `input-available`（执行中），
 * 卡片上那颗转圈和「命令运行中，暂无输出」都是假的。渲染层用它把这档换成
 * `approval-requested`（琥珀色时钟 + Tooltip「等待审批」），并跳过实时输出区。
 */
export function isAwaitingApproval(
  part: AgentMessagePart,
  confirmingToolCallIds?: ReadonlySet<string> | null
): boolean {
  return (
    part.type === 'tool-call' &&
    !!confirmingToolCallIds &&
    confirmingToolCallIds.has(part.toolCallId)
  )
}

/**
 * 「在飞且可单独停止」——判据与 `isCommandRunning` 同源（不看 `liveOutput`，理由见上），
 * 只是工具集合更宽。渲染层用它决定停止钮是「只停这条」还是「中止整轮」。
 */
export function isStoppableToolRunning(part: AgentMessagePart): boolean {
  if (part.type !== 'tool-call' || !isStoppableTool(part)) return false
  /**
   * 前台派活的 tool-result 在子 run 结束后才到，后台派活状态为 `background`。
   * 停止钮只在前台运行中（delegation.status === 'running'）显示。
   */
  if (part.toolName.startsWith('agent-') && part.delegation) {
    return part.delegation.status === 'running'
  }
  const { hasOutput, streamingInput } = toolState(part)
  return !hasOutput && !streamingInput
}

/** 消息里最后一段正文（列表预览 / 通知用） */
export function textOf(message: AgentChatMessage): string {
  return message.parts
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('')
    .trim()
}

/** HTML 转义（剪贴板 HTML 只用来传图，正文仍以纯文本为准，但也不能把用户内容当标签） */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 这条消息的「富文本版」：正文 + **图片附件**。
 *
 * 消息下方的复制按钮只写纯文本（`textOf` 拿不到 file part），于是复制带图的消息再粘进
 * 输入框就只剩文字。这里把图片按 `<img src>` 一起写进 `text/html`：粘贴回我们的输入框时
 * （`clipboardImageUrls` 只认同源 `/api/uploads` 与工作区媒体）会重新下载成附件；
 * 粘到别的富文本编辑器里至少也有一张按地址引用的图。
 *
 * 只带图片：PDF 之类的附件没法用 HTML 表达，硬塞一个链接反而像正文。
 */
export function clipboardHtmlOf(message: AgentChatMessage): string {
  const blocks: string[] = []
  for (const part of message.parts) {
    if (part.type === 'text' && !isBlankText(part.text)) {
      blocks.push(`<p>${escapeHtml(part.text).replace(/\n/g, '<br>')}</p>`)
    } else if (part.type === 'file' && part.mediaType.startsWith('image/')) {
      blocks.push(
        `<p><img src="${escapeHtml(part.url)}" alt="${escapeHtml(part.name)}"></p>`,
      )
    }
  }
  return blocks.join('')
}

/**
 * 工具调用的中文名（内置工具一个都不漏：漏掉的会**原样显示英文**，见 toolLabel 的兜底）。
 *
 * ⚠️ 这张表与 `packages/tools/src/**` 的注册清单是两份东西：新增工具时**这里也要加**，
 * 否则界面上就是「web_fetch」这种裸英文。判据：`grep -n 'tool({' packages/tools/src/*.ts`
 * 列出来的每个 key 都该在下面有一条。
 */
export const TOOL_LABELS: Record<string, string> = {
  // 命令工具与其它内置工具统一使用稳定的公开名称
  read: '读取文件',
  write: '写入文件',
  edit: '编辑文件',
  glob: '查找文件',
  grep: '搜索内容',
  run_command: '执行命令',
  // 终端助手（客户端执行）的四个工具。名字与 run_command 刻意分开：前者在**用户
  // 眼前那条终端**里敲（等同人手输入），后者是服务端起一个子进程，失败面完全不同，
  // 卡片上混成同一个名字会让人分不清命令到底跑在哪。
  run_in_terminal: '在终端执行',
  read_terminal_output: '读取终端输出',
  send_keys: '发送按键',
  list_terminal_sessions: '列出终端会话',
  // 全局只读工具：不依赖工作区，任何会话（含未绑定目录的「任务」会话）都可用
  web_fetch: '抓取网页',
  screenshot: '网页截图',
  skill: '读取技能',
  ask: '向用户提问',
  // 子智能体（subagent）派活：引擎的工具名就是 `agent-<subagentId>`，见
  // packages/agent/src/subagents.ts 的 SUBAGENT_SPECS。不用图标区分主次，
  // 一张卡 + 「子智能体 · xxx」的标题已经够读。
  'agent-explorer': '子智能体 · 侦察',
  'agent-reviewer': '子智能体 · 审查',
  // 统一任务工具：管理后台子智能体、后台命令等所有已登记任务
  task_list: '查看后台任务',
  task_wait: '等待后台任务',
  // 提前结束一条后台任务（子智能体 / 后台命令）
  task_cancel: '停止后台任务'
}

/** ACP agent 不给 name 时的占位工具名（与 @fizz/acp 的 acp.ts 里 ACP_UNNAMED_TOOL 一致） */
const ACP_UNNAMED_TOOL = 'tool'

/**
 * **外部 agent 自己起的工具名** → 中文。
 *
 * 与 `TOOL_LABELS` 分开：那张表是「本项目内置工具」，把 `exec_command` 混进去会让人
 * 以为 Fizz 也有同名工具（`grep 'tool({' packages/tools/src` 对不上）。
 *
 * 为什么需要它：ACP 的 `toolCall.name` 是 agent 内部的程序化工具名，认不出时
 * `toolCardTitle` 会**原样**把名字画到卡片标题上 —— codex 就是满屏 `exec_command`。
 * 只登记「确认会出现在 `name` 字段里」的：codex-acp 对文件改动（`fileChange`）、
 * MCP 工具、网页搜索**不给 name**（靠 `kind` 翻成「编辑文件 / 执行命令 / 搜索」），
 * 那几类不必登记；`dynamicToolCall` 的名字由 agent 侧动态注册，穷举不了，认不出仍原样显示。
 */
export const ACP_TOOL_LABELS: Record<string, string> = {
  // codex 的 unified exec：启动一条命令 / 往运行中的命令写 stdin（见 codex-acp 的 ToolCallName.ts）
  exec_command: '执行命令',
  write_stdin: '写入命令输入',
  // codex 的看图工具（与内置的 `screenshot` 网页截图不是一回事）
  view_image: '查看图片',
  // codex 的沙箱额外授权申请（codex-acp 自己造的那条 toolCall）
  request_permissions: '申请权限'
}

/**
 * ACP 的 `toolCall.kind` → 中文（agent 只给 kind + title、不给 name 时靠它翻）。
 *
 * 与 TOOL_LABELS 分开：这些是 ACP 协议枚举（read / edit / execute …），
 * 不是本项目的内置工具名，混在一张表里会被误当成内置工具命中。
 */
export const ACP_KIND_LABELS: Record<string, string> = {
  read: '读取',
  edit: '编辑文件',
  delete: '删除文件',
  move: '移动文件',
  search: '搜索',
  execute: '执行命令',
  think: '思考',
  fetch: '抓取网页',
  switch_mode: '切换模式',
  other: '工具调用',
  [ACP_UNNAMED_TOOL]: '工具调用'
}

export function toolLabel(name: string): string {
  const label = TOOL_LABELS[name] ?? ACP_TOOL_LABELS[name] ?? ACP_KIND_LABELS[name]
  // 认不出的工具名原样返回（agent 自己起的名，本来就是给终端用户看的英文名）
  return label ? t(label) : name
}

/**
 * 工具卡**头部标题**：内置工具名 → ACP 种类 → 原始名。
 *
 * ⚠️ 占位名（ACP agent 没给 name，历史上会把 agent 的 title 填进来）时千万别退回
 * `part.title`：那是 agent 给的自然语言描述，脚本 / 命令工具会把整段脚本塞进去
 * （`Bash: cat deploy.sh`），摆到标题上卡片就变成一长串命令。想看原文悬停工具名后面的
 * 明细（截断 + Tooltip，见 ToolHeader 的 detail）。
 */
export function toolCardTitle(name: string, kind?: string): string {
  const known = TOOL_LABELS[name]
  if (known) return t(known)
  if (!name || name === ACP_UNNAMED_TOOL) {
    const label = kind ? ACP_KIND_LABELS[kind] : undefined
    return t(label ?? ACP_KIND_LABELS.other)
  }
  return toolLabel(name)
}

/** 工具卡只画在 tool-call part 上 */
export type ToolCallPart = Extract<AgentMessagePart, { type: 'tool-call' }>

/**
 * 工具卡头部：**有步骤标题就把它当标题**，工具名退到明细最前面
 * （`修复类型错误` / `编辑文件 · src/parts.ts`）。
 *
 * 标题来自 `part.label`（插件 `tool:annotate` 钩子写进来的通用字段，内置实现是
 * `plugins/tool-intent`）；没有就退回工具名，与改造前完全一致。
 *
 * 退位而不是丢掉工具名：标题说的是「为什么」，工具名说的是「用什么干的」，
 * 排查时两样都要看。
 */
export function toolCardHead(
  part: ToolCallPart,
  detail?: string
): { title: string; detail?: string; acpKind?: string; toolIcon?: string } {
  /**
   * 类别与插件声明的图标一并带出去：卡片头部用它兜底图标（工具名认不出时按 `read` / `edit` … 取字形）。
   * 放在这个返回值里而不是让每个调用点自己传 —— 卡片的标题与图标必须同一来源，
   * 漏一个就会出现「文字写『读取』、图标是扳手」（用户报过）。
   */
  const acpKind = part.acpKind
  const toolIcon = typeof part.toolIcon === 'string' && part.toolIcon.trim() ? part.toolIcon.trim() : undefined
  // 派活卡：用「子智能体 · <显示名>」。自定义子智能体的名字随 delegation 落盘，
  // 所以定义被删掉之后历史卡片仍显示当时的名字，而不是 `agent-custom-1a2b3c4d`。
  const delegationName = part.toolName.startsWith('agent-') ? part.delegation?.name : undefined
  const adaptedLabel = toolDisplayOf(part).label
  // 插件工具注册时声明的展示标题（ctx.tools.register 的 label）：它比内置表 / 原工具名更贴切
  const pluginLabel = typeof part.toolLabel === 'string' ? part.toolLabel.trim() : ''
  const step = typeof part.label === 'string' ? part.label.trim() : ''
  // 插件前端工具视图提供的标题兜底 / 摘要（如计划快照）；没有插件就什么也不加
  const pluginTitle = step ? undefined : pluginToolTitleOf(part)
  const label = delegationName
    ? t('子智能体 · {name}', { name: delegationName })
    : pluginTitle || adaptedLabel || (pluginLabel || toolTitleForPart(part))
  const kind = {
    ...(acpKind ? { acpKind } : {}),
    ...(toolIcon ? { toolIcon } : {})
  }
  const effectiveDetail = detail ?? pluginToolSummaryOf(part)
  if (!step) return effectiveDetail ? { title: label, detail: effectiveDetail, ...kind } : { title: label, ...kind }
  const extra = effectiveDetail?.trim()
  return extra
    ? { title: step, detail: `${label} · ${extra}`, ...kind }
    : { title: step, detail: label, ...kind }
}

/**
 * 按 part 的来源选工具标题。
 *
 * `toolCardTitle(name, kind)` 兼容旧调用点，但它把内置工具表放在 ACP 表之前；
 * 直接拿它渲染外部 agent 的同名 `read` / `edit` 会把 ACP 工具误标成 Fizz 内置工具。
 */
function toolTitleForPart(part: ToolCallPart): string {
  const adapterId = toolDisplayAdapterIdOf(part)
  if (adapterId === 'builtin') {
    return toolCardTitle(part.toolName, part.acpKind)
  }
  if (adapterId !== 'acp' && !adapterId.startsWith('acp:')) return t(part.toolName)
  if (!part.toolName || part.toolName === ACP_UNNAMED_TOOL) {
    return t(ACP_KIND_LABELS[part.acpKind ?? ''] ?? ACP_KIND_LABELS.other)
  }
  const known = ACP_TOOL_LABELS[part.toolName]
  if (known) return t(known)
  const kind = part.acpKind ? ACP_KIND_LABELS[part.acpKind] : undefined
  return t(kind ?? part.toolName)
}

/** 把多行入参（命令 / 脚本 / prompt）压成一行：抬头右侧只有一行的高度 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * 工具调用的**主入参明细**：命令 / 路径 / 搜索词 / 派活 prompt（一行）。
 *
 * 与 `ToolHeader` 的 `detail` 是两个用途：那个是卡片自己的明细位，由 `PartView` 按分支
 * 各算各的（插件工具可由前端 `tools[name].summary` 提供）；这里只服务过程分组抬头右侧——
 * 要求各工具口径一致，而且**入参还在流式生成时也认得**（`input` 还没收口，只能从
 * `inputText` 的半截 JSON 里抠）。
 *
 * 命令带 `$` 前缀（与卡片内容区同一写法），一眼能分出「这是条命令」。
 */
export function toolDetailOf(part: ToolCallPart): string | undefined {
  const display = toolDisplayOf(part)
  if (display.detail) return display.detail
  // 插件前端声明的摘要（如待办进度）优先于通用兜底
  const pluginSummary = part.inputText ? undefined : pluginToolSummaryOf(part)
  if (pluginSummary) return oneLine(pluginSummary)
  if (part.inputText && display.previewDetailFields?.length) {
    for (const key of display.previewDetailFields) {
      const value = partialJsonString(part.inputText, key)
      if (value?.trim()) return oneLine(`${display.detailPrefix ?? ''}${value}`)
    }
  }
  // 入参还没给出可用字段时退回 part.title（ACP 等外部工具常只带一句描述）
  const title = typeof part.title === 'string' ? part.title.trim() : ''
  return title ? oneLine(title) : undefined
}

/** ask 工具名（与 @fizz/tools 侧的 ASK_FOLLOWUP_TOOL 一致；web 不依赖 Node 侧包） */
export const ASK_FOLLOWUP_TOOL = 'ask'

/** 把工具的入参 / 输出压成可读字符串（ai-elements 的 ToolInput/ToolOutput 吃 unknown） */
export function previewValue(value: unknown, max = 2000): string {
  if (value === null || value === undefined) return ''
  const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return raw.length > max ? `${raw.slice(0, max)}\n${t('…（已截断）')}` : raw
}

/** JSON 字符串里的单字符转义；只解传输层，不递归解正文里的反斜杠。 */
const JSON_UNESCAPE: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  '"': '"',
  '\\': '\\',
  '/': '/'
}

/**
 * 从**可能截断**的入参 JSON 文本里抠一个字符串字段的值（工具入参流式生成期用）。
 *
 * 只定位顶层字符串属性，跳过正文与嵌套值，避免旧正文里出现同名词时取错字段。
 * 参数未闭合也能预览；末尾尚未到齐的转义 / Unicode 代理对留到下一帧再显示。
 * 只喂渲染，抠不出来返回 undefined（调用方据此回退）；这份文本永不落盘，
 * 收口时以完整 `tool-call` 的 `input` 为准。
 */
export function partialJsonString(text: string, key: string): string | undefined {
  let depth = 0
  let previous = ''
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (/\s/.test(ch)) continue
    if (ch === '"') {
      let end = i + 1
      for (; end < text.length; end += 1) {
        if (text[end] === '\\') end += 1
        else if (text[end] === '"') break
      }
      if (end >= text.length) return undefined
      if (depth === 1 && (previous === '{' || previous === ',')) {
        let name: unknown
        try { name = JSON.parse(text.slice(i, end + 1)) } catch { return undefined }
        if (name === key) {
          let start = end + 1
          while (start < text.length && /\s/.test(text[start])) start += 1
          if (text[start++] !== ':') return undefined
          while (start < text.length && /\s/.test(text[start])) start += 1
          return text[start] === '"' ? jsonStringPrefix(text, start) : undefined
        }
      }
      i = end
      previous = '"'
      continue
    }
    if (ch === '{' || ch === '[') depth += 1
    else if (ch === '}' || ch === ']') depth -= 1
    previous = ch
  }
  return undefined
}

/** 从开引号起读一个 JSON 字符串前缀；完整字符串与 JSON.parse 的解码结果一致。 */
function jsonStringPrefix(text: string, start: number): string {
  let out = ''
  let highSurrogate = ''
  for (let i = start + 1; i < text.length; i += 1) {
    let ch = text[i]
    if (ch === '"') return out + highSurrogate
    if (ch === '\\') {
      const next = text[i + 1]
      if (next === undefined) break
      if (next === 'u') {
        const hex = text.slice(i + 2, i + 6)
        if (!/^[\da-f]{4}$/i.test(hex)) break
        ch = String.fromCharCode(parseInt(hex, 16))
        i += 5
      } else {
        if (!Object.hasOwn(JSON_UNESCAPE, next)) break
        ch = JSON_UNESCAPE[next]
        i += 1
      }
    }
    // 增量也可能恰好切在原始 emoji 的两个 UTF-16 code unit 中间。
    if (highSurrogate) {
      out += highSurrogate
      highSurrogate = ''
    }
    const code = ch.charCodeAt(0)
    if (code >= 0xd800 && code <= 0xdbff) highSurrogate = ch
    else out += ch
  }
  return out
}

/** 流式入参预览只读适配器声明的字段；正式 input 到达后不再解析、不修改原始 part。 */
export function streamingToolPreview(part: AgentMessagePart): { detail?: string; text?: string } | null {
  if (part.type !== 'tool-call' || typeof part.inputText !== 'string' || !part.inputText.trim()) return null
  const display = toolDisplayOf(part)
  const pick = (fields: readonly string[] | undefined, allowWhitespace = false): string | undefined => {
    for (const field of fields ?? []) {
      const value = partialJsonString(part.inputText!, field)
      if (value !== undefined && (allowWhitespace ? value.length > 0 : value.trim().length > 0)) return value
    }
    return undefined
  }
  const detailValue = pick(display.previewDetailFields)
  const detail = detailValue ? `${display.detailPrefix ?? ''}${detailValue}` : undefined
  const content = pick(display.previewTextFields, true)
  if (display.semantic === 'command' && detail) return { detail, text: detail }
  if (detail || content) return { ...(detail ? { detail } : {}), ...(content ? { text: content } : {}) }
  return null
}

/**
 * 工具失败时给用户看的错误文本。
 *
 * ⚠️ **不能直接 `String(output)`**：ACP 后端（opencode 等）的 `rawOutput` 是个**对象**
 * （`acp.ts` 里 `output: update.rawOutput ?? {}`），`String({...})` 出来就是 `[object Object]`
 * —— 实测：只读模式下 write 被拒，工具卡上会多出一行红色的 `[object Object]`。
 *
 * 所以先尽量抠「人话」（string / `{ text | message | error | content }` / 数组逐项），
 * 抠不出来才退回**单行** JSON —— 卡片里那个 div 没有 `whitespace-pre-wrap`，
 * 多行 JSON（`JSON.stringify(x, null, 2)`）会被折成一坨，所以这里刻意不缩进。
 */
export function toolErrorText(output: unknown): string {
  const text = readableText(output)
  if (text) return text
  if (output === undefined || output === null) return t('工具执行失败')
  try {
    const json = JSON.stringify(output)
    // `{}` / `[]` 等于没信息 —— ACP 侧 `output: update.rawOutput ?? {}` 的缺省就是这个
    if (!json || json === '{}' || json === '[]') return t('工具执行失败')
    return json.length > 600 ? `${json.slice(0, 600)}${t('…（已截断）')}` : json
  } catch {
    // 循环引用之类
    return t('工具执行失败')
  }
}

/**
 * ACP 有时会在过程 content 与最终 rawOutput 中重复携带同一条失败正文。
 * 过程文本与统一错误块相同就不必再画一遍；不同的过程输出仍保留。
 */
export function isDuplicateToolErrorText(text: string, output: unknown): boolean {
  const candidate = text.trim()
  return candidate.length > 0 && candidate === toolErrorText(output).trim()
}

/**
 * 工具输出里的「人话」文本（成功结果用）：字符串直接用；对象按 text / message / content /
 * stdout / stderr 依次钻。抠不出来返回 null —— 调用方（ACP 工具直显）据此决定回退折叠卡。
 */
export function toolOutputText(output: unknown): string | null {
  return readableText(output)
}

/**
 * 从任意形状里抠可读文本：字符串直接用；对象按 `text` / `message` / `error` / `content` / `stderr`
 * 依次往下找（ACP 的 content block 是 `{ type: 'text', text }`，包一层 `content` 也能钻进去）。
 * 深度限 4 层，避免自引用对象把调用栈打爆。抠不出来返回 null（交给调用方兜底）。
 */
function readableText(value: unknown, depth = 0): string | null {
  if (depth > 4) return null
  if (typeof value === 'string') return value.trim() || null
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => readableText(item, depth + 1))
      .filter((item): item is string => item !== null)
    return parts.length ? parts.join('\n') : null
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['text', 'message', 'error', 'content', 'stdout', 'stderr']) {
      const hit = readableText(record[key], depth + 1)
      if (hit) return hit
    }
  }
  return null
}
