/**
 * 一轮对话的运行注册表：把「Agent 循环的生命周期」从「客户端那条 SSE 连接」上摘下来。
 *
 * 背景：以前一轮对话就活在 `POST /api/chat` 的那个 `streamSSE` 回调里 —— 客户端一断开
 * （刷新页面、Ctrl+R、切标签页）服务端就把整轮 abort 掉，助手回复也只在那条流结束时
 * 才落盘，于是「刷新 = 现场全丢」。
 *
 * 现在改成：run 由这里托管，`POST /api/chat` 只负责**启动**它并把自己订阅上去。
 * 连接断开只是退订（`sub.close()`），run 继续跑完并照常落盘 —— 已经产生的正文 / 思考
 * / 工具调用一点不少。客户端（刷新后 / 切回会话时）发现 run 还在跑而本地没人订着它，
 * 用 `GET /api/chat/active` 查到后经 `GET /api/chat/stream?requestId=` 重新 attach：
 * 先回放帧日志再转直播，现场就回来了。`POST /api/chat/abort` 仍可按 conversationId
 * 直接停掉一条 run（用户点「停止」，或 attach 不可用时的兜底）。
 *
 * ⚠️ 这里刻意**只放内存**：服务端进程重启后 run 全丢。
 * 退出时不会「丢一半」：`abortAllRuns()`（进程退出钩子调）会先中止所有 run，
 * 让 chat-turn 的收尾把已产生的部分正文落盘，再退出。
 */
import { randomUUID } from 'node:crypto'
import type { AgentChatMessage, QueuedMessage } from '@fizz/workspace/message-types'
import type { AgentConfirmInput } from '@fizz/agent/types'
import type { AiPermissionMode } from '@fizz/workspace/model-settings'
import type { ChatRunSummary, ChatStreamFrame } from '@fizz/agent'
import { abortAcpTurn } from '@fizz/acp'
import { emitTrace, hasTraceSubscribers } from '@fizz/plugin'
import { chatRuns } from './state'

/** 一条连接在这条 run 上的订阅位：run 只管把帧塞进来，怎么写到网络由调用方决定 */
export interface ChatRunSubscriber {
  push: (frame: ChatStreamFrame) => void
  /** run 结束 / 订阅方主动退订：让写泵收场 */
  close: () => void
}

export interface ChatRun {
  requestId: string
  conversationId: string
  workspaceId: string
  backend: 'builtin' | 'acp'
  /** 用户点「停止」时 abort 它（runAgent / runAcpAgent 的 signal） */
  controller: AbortController
  /**
   * 正在执行的 run_command 停止表（toolCallId → 只停它的 stop）。
   * 由 tools 层的 per-command AbortController 经 runAgent → mountAssembly 注册，
   * `POST /api/chat/command/stop` 命中它 = 杀那一条命令的进程树，与整轮停止
   * （`controller`）互不影响。收尾时清空（chat-turn 的 .then 链）。
   */
  commandStops: Map<string, () => void>
  /**
   * 单条命令 / 子智能体转后台控制表（toolCallId → detach()）。
   * `POST /api/chat/command/detach` 命中它：本地工作区且非 confirm 档时把仍在跑的命令
   * 或派活移交给后台任务登记表，返回任务 id。收尾清空。
   */
  commandDetaches: Map<string, () => Promise<{ id: string } | null>>
  /**
   * 这一轮的**活权限档**（内置 Agent 三档：full / confirm / readonly）。
   *
   * 工具集一轮建一次，静态档会把权限快照死在整轮里；`runAgent` 拿的是
   * `() => run.permissionMode` 这个 getter，闸门**每次工具调用现取** —— 用户在
   * 运行中用输入框那颗 pill 切档时，`POST /api/chat/permission` 改的就是这个字段，
   * 下一次工具调用立刻按新档裁决（不必等下一轮）。收尾不重置（run 结束后即被回收）。
   * ACP 会话另有一套 `acpPermissionMode`，这条字段对它们无意义。
   */
  permissionMode: AiPermissionMode
  /** 当前 run 的审批通道；worker 写操作和普通 Agent 工具共用同一队列。 */
  requestConfirm?: (req: AgentConfirmInput) => Promise<boolean>
  /**
   * 这一轮**活**的上下文窗口（token）。`runAgent` 拿 `getContextWindow` 现取 ——
   * 用户在模型面板里调窗口时，`POST /api/chat/context-window` 改的就是这个字段，
   * 下一个步骤边界的压缩判定与 `context-usage.size` 立刻按新值走。
   *
   * 只有内置 Agent 的轮次有值（ACP 自己管上下文）；没传时 getter 退回环境变量兜底。
   */
  contextWindow?: number
  /** 模型窗口上限：运行中改窗口时按它 clamp，别让请求把窗口抬到模型实际支持之上 */
  contextWindowMax?: number
  /** 容器运行时的窗口转发器；准备期间尚未挂载时只记活值，开流后补齐最新值。 */
  updateContextWindow?: (value: number) => Promise<boolean>
  /**
   * 运行中插话（steer）的收件箱：POST /api/chat/steer 把消息 push 进来，
   * agent 循环在下一个工具步骤边界经 `pollSteer` 消费（见 packages/agent 的
   * `onIterationComplete`）。abort / 收尾兜底后清空（见 chat-turn 的收尾链）。
   * 只有 内置后端的 run 会收（steer 路由对 acp 会话直接 400）。
   */
  steerInbox: AgentChatMessage[]
  /** 待生效插话的队列快照（仅本轮内存），用于取消后恢复原目标与附件，不写消息历史。 */
  steerQueueItems?: Map<string, QueuedMessage>
  /** ACP 轮次的中止要杀进程（只 abort signal 不够）：会话坐标 */
  acpTarget?: { agentId: string; conversationId: string }
  /**
   * 这一轮助手消息的落盘 id（发起那一轮的客户端给的，见 `ChatRequest.assistantMessageId`）。
   * 收尾落盘沿用它，`ChatRunSummary` 也把它给出去 —— 接手这条 run 的端才能用同一个 id 建占位。
   */
  assistantMessageId?: string
  /** 帧日志（含第 0 帧的 start）：新连接据此**回放**出完整现场 */
  frames: ChatStreamFrame[]
  subscribers: Set<ChatRunSubscriber>
  startedAt: number
  finishedAt?: number
  finishReason?: string
  /**
   * `finishRun` 时 resolve。「停止」端点用它等这一轮**真正收尾**（runner 结束、
   * 部分产出落盘、挂起的审批 / 提问解开）后再应答 —— 否则调用方拿「还没落盘」的
   * 状态去拉历史，会看不到已生成的部分。
   */
  done: Promise<void>
}

/**
 * ⚠️ run 注册表**不在本文件里**，而挂在 `state.ts` 的 globalThis 单例上（`chatRuns`）。
 *
 * 原因：`server/state-ws.ts`（tsx 加载）为了推 `activeRuns` 快照要读 run 表，而 run 是
 * **Route Handler（Turbopack 加载）** 建的 —— 两个加载器各有模块缓存，写成模块级
 * `Map` 会变成两份互不可见的实例，`listActiveRuns()` 永远返回空。详见 AGENTS.md 的
 * 「双加载器单例」。
 */
/** requestId → run */
const runs = chatRuns.runs
/** conversationId → requestId：abort 端点据此找「这个会话有没有在跑」 */
const activeByConversation = chatRuns.activeByConversation
/** startTurn 完成异步准备前的同步占位，避免并发 POST 都通过活跃检查。 */
const startingByConversation = chatRuns.startingByConversation

/** 帧日志超过这个数就把相邻 delta 合并（回放等价、内存有界） */
const MAX_FRAMES = 4000
/** 跑完的 run 在表里多留一会儿：覆盖「刚好跑完时刷新」的竞态 */
const FINISHED_RETENTION_MS = 60_000

/**
 * 把相邻的 `text-delta` / `reasoning-delta` 合并成一条。
 *
 * 只合并**同类型且相邻**的：delta 是纯字符串拼接，合并后回放出来的 parts 完全一致；
 * 而 tool / confirm 帧天然稀疏，不会被合并也不会被打乱顺序。
 */
/** 帧日志压缩：合并相邻 delta / 同类增量。导出供测试直接验（合并等价性） */
export function compactFrames(frames: ChatStreamFrame[]): ChatStreamFrame[] {
  const out: ChatStreamFrame[] = []
  for (const frame of frames) {
    const prev = out[out.length - 1]
    const event = frame.event
    const prevEvent = prev?.event
    if (event?.type === 'text-delta' && prevEvent?.type === 'text-delta') {
      out[out.length - 1] = {
        ...(prev as ChatStreamFrame),
        event: { type: 'text-delta', delta: prevEvent.delta + event.delta }
      }
      continue
    }
    if (event?.type === 'reasoning-delta' && prevEvent?.type === 'reasoning-delta') {
      out[out.length - 1] = {
        ...(prev as ChatStreamFrame),
        event: { type: 'reasoning-delta', delta: prevEvent.delta + event.delta }
      }
      continue
    }
    // 工具入参增量：同一个 toolCallId 的相邻帧合并（拼接后回放出的文本完全一致）。
    // 写文件这类调用的增量帧是全场最密的（比正文还密），不合并会把帧日志撑爆。
    if (
      event?.type === 'tool-call-delta' &&
      prevEvent?.type === 'tool-call-delta' &&
      prevEvent.toolCallId === event.toolCallId &&
      (!prevEvent.toolAdapterId || !event.toolAdapterId || prevEvent.toolAdapterId === event.toolAdapterId) &&
      (!prevEvent.toolAdapterProfile || !event.toolAdapterProfile || prevEvent.toolAdapterProfile === event.toolAdapterProfile)
    ) {
      const toolName = prevEvent.toolName ?? event.toolName
      out[out.length - 1] = {
        ...(prev as ChatStreamFrame),
        event: {
          type: 'tool-call-delta',
          toolCallId: event.toolCallId,
          ...(toolName ? { toolName } : {}),
          ...(prevEvent.toolAdapterId ?? event.toolAdapterId
            ? { toolAdapterId: prevEvent.toolAdapterId ?? event.toolAdapterId }
            : {}),
          ...(prevEvent.toolAdapterProfile ?? event.toolAdapterProfile
            ? { toolAdapterProfile: prevEvent.toolAdapterProfile ?? event.toolAdapterProfile }
            : {}),
          ...(prevEvent.toolLabel ?? event.toolLabel
            ? { toolLabel: prevEvent.toolLabel ?? event.toolLabel }
            : {}),
          ...(prevEvent.toolIcon ?? event.toolIcon
            ? { toolIcon: prevEvent.toolIcon ?? event.toolIcon }
            : {}),
          ...(prevEvent.toolPluginId ?? event.toolPluginId
            ? { toolPluginId: prevEvent.toolPluginId ?? event.toolPluginId }
            : {}),
          inputTextDelta: prevEvent.inputTextDelta + event.inputTextDelta
        }
      }
      continue
    }
    // 工具输出增量（run_command 实时输出）：同 toolCallId 同 stream 相邻合并。
    // 命令输出帧是全场最密的（stdout 每秒多帧），不合并把 4000 帧上限刷爆后
    // 回放会把更早的帧挤掉。合并后回放内容守恒（纯字符串拼接）。
    if (
      event?.type === 'tool-output-delta' &&
      prevEvent?.type === 'tool-output-delta' &&
      prevEvent.toolCallId === event.toolCallId &&
      prevEvent.stream === event.stream
    ) {
      out[out.length - 1] = {
        ...(prev as ChatStreamFrame),
        event: {
          type: 'tool-output-delta',
          toolCallId: event.toolCallId,
          stream: event.stream,
          delta: prevEvent.delta + event.delta
        }
      }
      continue
    }
    out.push(frame)
  }
  return out
}

/** 建一条 run 并登记：第 0 帧就是 `start`（客户端据此拿到 requestId） */
export function createRun(input: {
  conversationId: string
  workspaceId: string
  backend: 'builtin' | 'acp'
  acpTarget?: { agentId: string; conversationId: string }
  /** 这一轮助手消息的落盘 id（客户端给的；缺省收尾时自生成，见 ChatRun.assistantMessageId） */
  assistantMessageId?: string
  /** 已落盘 / 写入 ACP 视图的本轮提问；与 start 一起回放，不能只靠另一次历史请求补齐。 */
  userMessage?: AgentChatMessage
  /** 起始的活权限档（缺省 confirm，与 chat-turn 的 `input.permissionMode ?? 'confirm'` 一致） */
  permissionMode?: AiPermissionMode
  /** 起始的活上下文窗口（内置 Agent 按模型与会话覆盖值解析好传进来） */
  contextWindow?: number
  contextWindowMax?: number
}): ChatRun {
  const requestId = randomUUID()
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })
  const run: ChatRun = {
    requestId,
    conversationId: input.conversationId,
    workspaceId: input.workspaceId,
    backend: input.backend,
    ...(input.acpTarget ? { acpTarget: input.acpTarget } : {}),
    ...(input.assistantMessageId ? { assistantMessageId: input.assistantMessageId } : {}),
    controller: new AbortController(),
    steerInbox: [],
    commandStops: new Map(),
    commandDetaches: new Map(),
    permissionMode: input.permissionMode ?? 'confirm',
    ...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
    ...(input.contextWindowMax !== undefined ? { contextWindowMax: input.contextWindowMax } : {}),
    frames: [{ type: 'start', requestId, ...(input.userMessage ? { userMessage: input.userMessage } : {}) }],
    subscribers: new Set(),
    startedAt: Date.now(),
    done
  }
  emitTrace(run, 'turn-start', { startedAt: run.startedAt })
  if (input.userMessage && hasTraceSubscribers()) emitTrace(run, 'user-message', {
    text: input.userMessage.parts.filter(part => part.type === 'text').slice(0, 16)
      .map(part => part.text.slice(0, 16384)).join('\n').slice(0, 16384)
  })
  runs.set(requestId, run)
  activeByConversation.set(input.conversationId, requestId)
  // 存 resolve 供 finishRun 用（挂在函数属性上，不进 ChatRun 公开形状）
  doneResolves.set(requestId, resolveDone)
  return run
}

/** requestId → finishRun 时要 resolve 的那个函数（见 createRun）—— 同样在全局单例里 */
const doneResolves = chatRuns.doneResolves

export function getRun(requestId: string): ChatRun | undefined {
  return runs.get(requestId)
}

/** 这个会话有没有正在跑的 run（已结束的不算） */
export function findActiveByConversation(conversationId: string): ChatRun | undefined {
  const requestId = activeByConversation.get(conversationId)
  if (!requestId) return undefined
  const run = runs.get(requestId)
  return run && run.finishedAt === undefined ? run : undefined
}

/** 同步保留会话启动位；run 登记前的异步准备期间也只能有一个发起者。 */
export function reserveConversationRunStart(conversationId: string): boolean {
  if (startingByConversation.has(conversationId) || findActiveByConversation(conversationId)) return false
  startingByConversation.add(conversationId)
  return true
}

/** startTurn 返回或失败时释放启动位；成功 run 已由 activeByConversation 接管。 */
export function releaseConversationRunStart(conversationId: string): void {
  startingByConversation.delete(conversationId)
}

/**
 * 会话归档 / 删除前停掉正在跑的轮次，并等它**真正收尾**再返回。
 *
 * 为什么归档 / 删除也要停：run 只活在内存里，归档后可逆、删除则把落盘数据一起删掉；
 * 放着不管的话工具还在跑、命令进程还在占端口，收尾落盘又会因为「会话不存在」失败
 * （只留一行日志）。这里走与 `/api/chat/abort` 同一套收尾口径：ACP 先发
 * `session/cancel` 等它自己收场（保留进程与会话），超时才杀进程兜底；
 * 同时 abort signal 让已产生的半截正文落盘。删除会话时调用方还要额外
 * `abortAcpTurn` 收掉常驻进程（本函数成功取消后不会拆它）。
 *
 * @returns 停了一条返回 true；本来没在跑就是 no-op
 */
export async function stopConversationRun(
  conversationId: string,
  timeoutMs = 10_000
): Promise<boolean> {
  const run = findActiveByConversation(conversationId)
  if (!run) return false
  abortRun(run)
  const settled = await Promise.race([
    run.done.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs))
  ])
  if (!settled && run.acpTarget) {
    // 兜底：取消不生效 / 工具卡死时强杀，别把归档 / 删除永远吊在这里。
    abortAcpTurn(run.acpTarget.agentId, run.acpTarget.conversationId)
    await Promise.race([run.done, new Promise<void>((resolve) => setTimeout(resolve, 1_000))])
  }
  return true
}

/**
 * 当前**所有**在跑的 run（摘要）。
 *
 * 用来给前端的运行态做对账：瞬时事件断线期间会丢（见 `@fizz/agent/event-types` 的
 * `ServerEvent` 说明），这份清单是「权威现状」—— 状态 WS 的 `activeRuns` 快照就是它，
 * 客户端拿它把「谁在跑 / 谁跑完了」补齐。已结束的 run 不在其中。
 */
export function listActiveRuns(): ChatRunSummary[] {
  const out: ChatRunSummary[] = []
  for (const run of runs.values()) {
    if (run.finishedAt === undefined) out.push(summarize(run))
  }
  return out
}

/** 给「这个会话有没有活在跑」的查询端点用的摘要（`GET /api/chat/active`） */
export function summarize(run: ChatRun): ChatRunSummary {
  return {
    requestId: run.requestId,
    conversationId: run.conversationId,
    status: run.finishedAt === undefined ? 'running' : 'finished',
    startedAt: run.startedAt,
    ...(run.finishReason ? { finishReason: run.finishReason } : {}),
    ...(run.assistantMessageId ? { assistantMessageId: run.assistantMessageId } : {})
  }
}

/**
 * 订阅一条 run：**注册订阅者与取帧快照在同一个同步块里**完成。
 *
 * Node 是单线程，`emit` 插不进这两步之间，所以不会出现「快照里有、队列里也有」（重复渲染）
 * 或「两边都没有」（丢帧）。调用方拿到快照先回放，再消费 `sub.push` 推来的直播帧。
 *
 * 已经跑完的 run 直接 `close()` 订阅者：回放完就收场，不留一条永远等不到帧的流。
 */
export function attach(run: ChatRun, sub: ChatRunSubscriber): ChatStreamFrame[] {
  const snapshot = run.frames.slice()
  if (run.finishedAt !== undefined) {
    sub.close()
    return snapshot
  }
  run.subscribers.add(sub)
  return snapshot
}

/** 入帧日志 + 扇出给所有订阅者 */
export function emit(run: ChatRun, frame: ChatStreamFrame): void {
  if (run.finishedAt !== undefined) return
  if (frame.type === 'event') {
    const event = frame.event
    if (!event) return
    if (!['text-delta', 'reasoning-delta', 'tool-call-delta', 'tool-output-delta', 'compaction-delta', 'subagent-event'].includes(event.type)) {
      emitTrace(run, event.type, { ...event })
    } else if (event.type === 'compaction-delta' && event.before !== undefined) {
      emitTrace(run, 'compaction-start', { before: event.before })
    } else if (event.type === 'subagent-event' && !['text-delta', 'reasoning-delta', 'tool-call-delta', 'tool-output-delta'].includes(event.event.type)) {
      emitTrace({ ...run, parentToolCallId: event.toolCallId }, `subagent:${event.event.type}`, { ...event.event })
    }
  } else if (frame.type === 'end') emitTrace(run, 'turn-end', { finishReason: frame.finishReason })
  run.frames.push(frame)
  if (run.frames.length > MAX_FRAMES) run.frames = compactFrames(run.frames)
  for (const sub of run.subscribers) sub.push(frame)
}

/** 收场：补一条 `end` 帧、广播、清订阅者、放行等待收尾的「停止」调用 */
export function finishRun(run: ChatRun, finishReason: string): void {
  if (run.finishedAt !== undefined) return
  // ⚠️ 必须走 `emit`（入日志 **且** 扇出）：只写 `run.frames` 再 `sub.close()` 的话，
  // 直播中的订阅者永远收不到 `end` —— 客户端会以为这条流是「断了」而不是「跑完了」，
  // 于是不落定终态、还留着一个转圈的输入框
  emit(run, { type: 'end', requestId: run.requestId, finishReason })
  run.finishReason = finishReason
  run.finishedAt = Date.now()
  if (activeByConversation.get(run.conversationId) === run.requestId) {
    activeByConversation.delete(run.conversationId)
  }
  for (const sub of [...run.subscribers]) sub.close()
  run.subscribers.clear()
  doneResolves.get(run.requestId)?.()
  doneResolves.delete(run.requestId)
  const timer = setTimeout(() => runs.delete(run.requestId), FINISHED_RETENTION_MS)
  // 别让这个定时器吊着进程（桌面端进程内直连时，退出会因为它在多活一分钟）
  ;(timer as { unref?: () => void }).unref?.()
}

/** 用户点「停止」：abort 这条 run 的 signal（挂起的审批 / 提问由路由侧解开） */
export function abortRun(run: ChatRun): void {
  /*
   * ⚠️ 先**主动**把每条在跑的命令停掉，再 abort。
   *
   * abort 走的是工具内部的 `abortSignal`，理论上会 `killChild`；但那条路依赖工具真的
   * 监听到信号（有的实现只在 `spawn` 前后检查一次），用户报过「整轮停止点了，`npx vite`
   * 还在跑、端口还占着」。`commandStops` 里存的是工具自己给的 stop（它会 kill 整棵进程树），
   * 直接调一遍最保险 —— 幂等，命令已经结束的会被工具自己忽略。
   */
  for (const stop of run.commandStops.values()) {
    try {
      stop()
    } catch {
      // 单条停止失败不该挡住整轮中止
    }
  }
  run.controller.abort()
}

/**
 * 进程退出前把**所有**还在跑的 run 中止掉。
 *
 * 为什么中止而不是放着不管：run 只在内存里，进程一死就全丢，而「这一轮已经产生的
 * 半截正文」是 chat-turn 挂在 `run.controller.signal` 上的 abort 监听器收尾时才落盘的
 * —— 不发 abort 就没有那次落盘，用户消息在、助手回复一个字都不在。
 *
 * 返回每条 run 的 `done`：调用方（退出钩子）等它们真正收尾完再 flush 存储、退出。
 * 卡住的 run 由调用方加超时兜底，别让退出无限期吊着。
 */
export function abortAllRuns(): Promise<void>[] {
  const pending: Promise<void>[] = []
  for (const run of runs.values()) {
    if (run.finishedAt !== undefined) continue
    abortRun(run)
    pending.push(run.done)
  }
  return pending
}
