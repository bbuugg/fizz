/**
 * 会话级后台完成通知：worker / 子智能体 / 后台命令在后台结束后，若主智能体不在等待中，
 * 自动开启新一轮把结果通知给主智能体。
 *
 * 设计要点：
 * - **同一类按业务 id 去重**（worker=dispatchId，subagent=taskId，command=taskId），同一对象的新一轮覆盖旧通知；
 * - 通知被等待工具（`worker_wait` / `task_wait`）领取时消费掉，避免本轮结束后重复唤醒；
 * - 主智能体正在跑时，在下一个步骤边界作为插话消息注入当前轮（见 chat-turn 的 pollSteer），
 *   不必等本轮结束；没有下一步时仍留在队列，由 chat-turn / 容器轮次的收尾链自动起新一轮；
 * - 会话有待续发的用户队列消息时让用户消息优先；暂停 / 失败态队列不挡自动唤醒；
 * - 挂 globalThis：模块可能被 tsx 与 Route Handler 各自加载一份，模块级 Map 会互相看不见。
 */
import { randomUUID } from 'node:crypto'
import { pasteFenceText } from '@fizz/agent/paste-block'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { appLog } from '@fizz/workspace'
import { chatRuns, domain } from './state'

interface NoticeBase {
  conversationId: string
  /** 同类通知内的业务 id */
  id: string
  createdAt: number
  /** 唤醒时追加的提示行（如仍在运行的 worker / 子智能体列表），由来源层提供 */
  extraLines?: () => string[]
}

export interface WorkerCompletionNotice extends NoticeBase {
  kind: 'worker'
  taskId: string
  title?: string
  status: 'completed' | 'failed'
  result?: string
  error?: string
  /** 终端进程仍存活、dispatch 可继续 worker_send 复用 */
  reusable?: boolean
  inferredCompletion?: boolean
}

export interface SubagentCompletionNotice extends NoticeBase {
  kind: 'subagent'
  title: string
  summary?: string
  status: 'done' | 'failed'
  result?: string
  error?: string
}

export interface CommandCompletionNotice extends NoticeBase {
  kind: 'command'
  title: string
  summary?: string
  status: 'done' | 'failed'
  result?: string
  error?: string
}

export type ConversationNotice =
  | WorkerCompletionNotice
  | SubagentCompletionNotice
  | CommandCompletionNotice

interface NoticeState {
  pending: Map<string, ConversationNotice>
  timers: Map<string, ReturnType<typeof setTimeout>>
  flushing: Set<string>
  rerun: Set<string>
}

const NOTICE_STATE_KEY = '__FIZZ_CONVERSATION_NOTICES__'
const NOTICE_RESULT_LIMIT = 4000

function noticeKey(kind: ConversationNotice['kind'], id: string): string {
  return `${kind}:${id}`
}

function noticeState(): NoticeState {
  const g = globalThis as unknown as Record<string, NoticeState | undefined>
  return (g[NOTICE_STATE_KEY] ??= {
    pending: new Map(),
    timers: new Map(),
    flushing: new Set(),
    rerun: new Set()
  })
}

function truncateNoticeText(text: string): string {
  return text.length > NOTICE_RESULT_LIMIT
    ? `${text.slice(0, NOTICE_RESULT_LIMIT)}\n…（结果过长已截断，完整内容可用 worker_list / task_wait 查看）`
    : text
}

/** 入队一条完成通知（已存在同 kind + id 则覆盖并重新计时） */
export function queueConversationNotice(notice: ConversationNotice): void {
  noticeState().pending.set(noticeKey(notice.kind, notice.id), notice)
  scheduleConversationWake(notice.conversationId)
}

/** 消费一条通知；传 conversationId 时校验归属，避免同名任务 id 误伤其他会话 */
export function consumeConversationNotice(
  kind: ConversationNotice['kind'],
  id: string,
  conversationId?: string
): boolean {
  const state = noticeState()
  const key = noticeKey(kind, id)
  const existing = state.pending.get(key)
  if (!existing) return false
  if (conversationId !== undefined && existing.conversationId !== conversationId) return false
  state.pending.delete(key)
  return true
}

/**
 * 主智能体当前轮仍在运行时，把该会话待投递通知取成一条可注入当前轮的插话消息。
 *
 * 与等待工具 / 自动唤醒共用同一份 pending 队列：取走即从队列删除，避免本轮结束后再被
 * 自动唤醒重复通知。没有待投递通知返回 null。
 */
export function takePendingNoticeMessageForSteer(conversationId: string): AgentChatMessage | null {
  const state = noticeState()
  const notices = [...state.pending.values()]
    .filter((notice) => notice.conversationId === conversationId)
    .sort((a, b) => a.createdAt - b.createdAt)
  if (notices.length === 0) return null
  for (const notice of notices) state.pending.delete(noticeKey(notice.kind, notice.id))
  return {
    // 保留 u- 前缀（user 消息 id 约定），客户端按 id 去重
    id: `u-${randomUUID()}`,
    role: 'user',
    parts: [{ type: 'text', text: pasteFenceText(formatNotices(notices)) }],
    createdAt: Date.now()
  }
}

/** 某会话下指定类型的待投递通知 id 列表 */
export function listPendingConversationNoticeIds(
  conversationId: string,
  kind: ConversationNotice['kind']
): string[] {
  return [...noticeState().pending.values()]
    .filter((notice) => notice.conversationId === conversationId && notice.kind === kind)
    .map((notice) => notice.id)
}

/** 清掉某个会话（不传 = 全部）待投递通知与定时器（删会话 / 归档 / 测试清理用） */
export function clearConversationNotices(conversationId?: string): void {
  const state = noticeState()
  if (conversationId === undefined) {
    state.pending.clear()
    for (const timer of state.timers.values()) clearTimeout(timer)
    state.timers.clear()
    state.rerun.clear()
    return
  }
  for (const [key, notice] of [...state.pending]) {
    if (notice.conversationId === conversationId) state.pending.delete(key)
  }
  const timer = state.timers.get(conversationId)
  if (timer) {
    clearTimeout(timer)
    state.timers.delete(conversationId)
  }
}

function isConversationBusy(conversationId: string): boolean {
  return (
    chatRuns.activeByConversation.has(conversationId) ||
    chatRuns.startingByConversation.has(conversationId)
  )
}

function uniqueLines(lines: string[]): string[] {
  return [...new Set(lines)]
}

function formatWorkerSection(notices: WorkerCompletionNotice[]): string[] {
  if (notices.length === 0) return []
  const lines = ['[worker 通知] 后台 worker 已完成，请据此继续处理：']
  for (const notice of notices) {
    const title = notice.title ?? notice.taskId
    lines.push(
      '',
      `- ${notice.status} · ${title} · dispatchId=${notice.id} · taskId=${notice.taskId}`
    )
    if (notice.error) lines.push(`  错误：${truncateNoticeText(notice.error)}`)
    if (notice.result) lines.push(`  结果：\n${truncateNoticeText(notice.result)}`)
    if (!notice.error && !notice.result) {
      lines.push('  （本轮没有返回文本结果，可用 worker_list 查看详情）')
    }
    if (notice.inferredCompletion) lines.push('  完成状态由终端输出空闲推断，请核实任务结果。')
    if (notice.reusable) {
      lines.push(
        '  （该 worker 终端仍存活：后续步骤/追问请用 worker_send 在这个 dispatchId 上继续，不要重新 worker_start 新建 worker，除非用户明确要求新开）'
      )
    }
  }
  const extra = uniqueLines(notices.flatMap((notice) => notice.extraLines?.() ?? []))
  if (extra.length > 0) lines.push('', ...extra)
  return lines
}

function formatSubagentSection(notices: SubagentCompletionNotice[]): string[] {
  if (notices.length === 0) return []
  const lines = ['[子智能体通知] 后台子智能体已完成，请据此继续处理：']
  for (const notice of notices) {
    const summary = notice.summary ? `（${notice.summary}）` : ''
    lines.push('', `- ${notice.status} · ${notice.title}${summary} · taskId=${notice.id}`)
    if (notice.error) lines.push(`  错误：${truncateNoticeText(notice.error)}`)
    if (notice.result) lines.push(`  结果：\n${truncateNoticeText(notice.result)}`)
    if (!notice.error && !notice.result) {
      lines.push('  （本轮没有返回文本结果，可用 task_list 查看详情）')
    }
  }
  const extra = uniqueLines(notices.flatMap((notice) => notice.extraLines?.() ?? []))
  if (extra.length > 0) lines.push('', ...extra)
  return lines
}

function formatCommandSection(notices: CommandCompletionNotice[]): string[] {
  if (notices.length === 0) return []
  const lines = ['[后台命令通知] 后台命令已结束，请据此继续处理：']
  for (const notice of notices) {
    const summary = notice.summary ? `（${notice.summary}）` : ''
    lines.push('', `- ${notice.status} · ${notice.title}${summary} · taskId=${notice.id}`)
    if (notice.error) lines.push(`  错误：${truncateNoticeText(notice.error)}`)
    if (notice.result) lines.push(`  结果：\n${truncateNoticeText(notice.result)}`)
    if (!notice.error && !notice.result) {
      lines.push('  （本轮没有返回文本结果，可用 task_list 查看详情）')
    }
  }
  const extra = uniqueLines(notices.flatMap((notice) => notice.extraLines?.() ?? []))
  if (extra.length > 0) lines.push('', ...extra)
  return lines
}

function formatNotices(notices: ConversationNotice[]): string {
  const workerNotices = notices.filter(
    (notice): notice is WorkerCompletionNotice => notice.kind === 'worker'
  )
  const subagentNotices = notices.filter(
    (notice): notice is SubagentCompletionNotice => notice.kind === 'subagent'
  )
  const commandNotices = notices.filter(
    (notice): notice is CommandCompletionNotice => notice.kind === 'command'
  )
  const lines: string[] = []
  const workerLines = formatWorkerSection(workerNotices)
  if (workerLines.length > 0) lines.push(...workerLines)
  const subagentLines = formatSubagentSection(subagentNotices)
  if (subagentLines.length > 0) {
    if (lines.length > 0) lines.push('')
    lines.push(...subagentLines)
  }
  const commandLines = formatCommandSection(commandNotices)
  if (commandLines.length > 0) {
    if (lines.length > 0) lines.push('')
    lines.push(...commandLines)
  }
  return lines.join('\n')
}

async function flushConversationNotices(conversationId: string): Promise<void> {
  const state = noticeState()
  if (state.flushing.has(conversationId)) {
    state.rerun.add(conversationId)
    return
  }
  state.flushing.add(conversationId)
  try {
    do {
      state.rerun.delete(conversationId)
      const notices = [...state.pending.values()]
        .filter((notice) => notice.conversationId === conversationId)
        .sort((a, b) => a.createdAt - b.createdAt)
      if (notices.length === 0) return
      const conversation = domain.getConversation(conversationId)
      if (!conversation || conversation.archivedAt) {
        for (const notice of notices) {
          state.pending.delete(noticeKey(notice.kind, notice.id))
        }
        return
      }
      // 主智能体正在回复：等这一轮收尾后由 chat-turn 的收尾链再调 schedule（或它在
      // worker_wait / task_wait 里直接把通知消费掉）；用户排队消息优先于自动唤醒。
      if (isConversationBusy(conversationId)) return
      // 有待发送且可续发的用户消息时让用户消息先跑；暂停 / 失败态的队列不挡自动唤醒
      const queueState = domain.getConversationQueueState(conversationId)
      if (queueState.items.length > 0 && !queueState.paused && !queueState.pausedReason) return
      const { startTurn } = await import('./chat-turn')
      const started = await startTurn({
        conversationId,
        // 走 pasted-text 围栏：用户消息里的这块自动通知会按「粘贴原文卡片」渲染
        // （行内预览 + 行数/字数，点开弹层看全文），不把一大段通知正文直接铺在气泡里。
        text: pasteFenceText(formatNotices(notices)),
        userMessageId: `notice-${randomUUID()}`
      })
      if (started.ok) {
        for (const notice of notices) {
          state.pending.delete(noticeKey(notice.kind, notice.id))
        }
        return
      }
      if (started.status === 409) {
        // 另一轮刚好起跑 / 正在起跑：保留通知，稍后再试；真跑起来后它的收尾链也会再调度
        scheduleConversationWake(conversationId, 500)
        return
      }
      console.warn(`[conversation] 自动唤醒主智能体失败（${conversationId}）：${started.message}`)
      appLog.warn('agent', '后台任务完成自动唤醒失败', started.message)
      for (const notice of notices) {
        state.pending.delete(noticeKey(notice.kind, notice.id))
      }
      return
    } while (state.rerun.has(conversationId))
  } catch (err) {
    console.warn('[conversation] 自动唤醒主智能体异常：', err)
    appLog.error(
      'agent',
      '后台任务完成自动唤醒异常',
      err instanceof Error ? err.message : String(err)
    )
  } finally {
    state.flushing.delete(conversationId)
  }
}

/**
 * 调度一次主智能体自动唤醒（防抖合并同一会话的多次完成通知）。
 *
 * 只有存在待投递通知时才会真的排定时器。主智能体在等待工具里时通知会被消费，
 * 不会再触发唤醒。
 */
export function scheduleConversationWake(conversationId: string, delayMs = 80): void {
  if (!conversationId) return
  const state = noticeState()
  const hasPending = [...state.pending.values()].some(
    (notice) => notice.conversationId === conversationId
  )
  if (!hasPending) return
  if (state.timers.has(conversationId)) return
  const timer = setTimeout(
    () => {
      state.timers.delete(conversationId)
      void flushConversationNotices(conversationId)
    },
    Math.max(0, delayMs)
  )
  timer.unref?.()
  state.timers.set(conversationId, timer)
}
