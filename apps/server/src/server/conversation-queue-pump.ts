import { randomUUID } from 'node:crypto'
import type { ChatRequest } from '@fizz/agent'
import type { ConversationQueuePumpInput, ConversationQueuePumpResult, ConversationQueueState } from '@fizz/workspace'
import type { QueuedMessage } from '@fizz/workspace/message-types'

const pendingPumps = new Map<string, ConversationQueuePumpInput>()

interface QueuePumpDomain {
  getConversationQueueState(conversationId: string): ConversationQueueState
  markConversationQueueItemDispatched(conversationId: string, itemId: string): unknown
  setConversationQueueFailure(conversationId: string): unknown
}

type QueueStartResult =
  | { ok: true }
  | { ok: false; status: number; message: string }

/** 服务端执行队首；依赖注入使调度边界可在不启动 Agent 的情况下验证。 */
export async function dispatchConversationQueue(
  conversationId: string,
  options: ConversationQueuePumpInput,
  deps: {
    domain: QueuePumpDomain
    dispatching: Set<string>
    isRunning: (conversationId: string) => boolean
    startTurn: (
      input: Pick<ChatRequest, 'conversationId' | 'text' | 'files' | 'assistantMessageId' | 'backend' | 'configId' | 'modelId' | 'acpOverrides' | 'reasoningEffort' | 'contextWindow'>
    ) => Promise<QueueStartResult>
    onQueueChanged: (conversationId: string) => void
    log?: (message: string, error?: unknown) => void
  }
): Promise<ConversationQueuePumpResult> {
  if (deps.dispatching.has(conversationId)) {
    const pending = pendingPumps.get(conversationId)
    // Keep an explicit user request (id / force) rather than replacing it with an automatic retry.
    if (options.id !== undefined || options.force === true || !pending) {
      pendingPumps.set(conversationId, options)
    }
    return { started: false }
  }
  deps.dispatching.add(conversationId)
  try {
    if (deps.isRunning(conversationId)) return { started: false }
    const snapshot = deps.domain.getConversationQueueState(conversationId)
    if (!options.force && (snapshot.paused || snapshot.pausedReason)) return { started: false }
    const item: QueuedMessage | undefined = options.id
      ? snapshot.items.find((queued) => queued.id === options.id)
      : snapshot.items[0]
    if (!item) return { started: false }

    const started = await deps.startTurn({
      conversationId,
      text: item.text,
      // 与前台发送一样，在轮次启动前固定 ID，运行摘要与最终落盘共用。
      assistantMessageId: `a-${randomUUID()}`,
      ...(item.files?.length ? { files: item.files } : {}),
      // 入队时冻结的模型目标：显式带上，让这一轮和前台发送走同一条解析路径，
      // 不依赖「切模型 PATCH 已在排队期间落盘」这个竞态前提。
      ...item.target,
      ...(item.acpOverrides ? { acpOverrides: item.acpOverrides } : {}),
      ...(item.reasoningEffort !== undefined ? { reasoningEffort: item.reasoningEffort } : {}),
      ...(item.contextWindow !== undefined ? { contextWindow: item.contextWindow } : {}),
    })
    if (started.ok) {
      deps.domain.markConversationQueueItemDispatched(conversationId, item.id)
      deps.onQueueChanged(conversationId)
      return { started: true }
    }
    // 409 代表另一轮已抢先开跑：队列项保留，等那一轮自然收尾再试。
    if (started.status === 409) return { started: false }

    // 配置 / 准备失败时保留这条消息，修复后可显式继续，不自动烧掉后续队列。
    deps.domain.setConversationQueueFailure(conversationId)
    deps.onQueueChanged(conversationId)
    deps.log?.(`队列消息启动失败（${conversationId}/${item.id}）：${started.message}`)
    return { started: false }
  } catch (err) {
    try {
      deps.domain.setConversationQueueFailure(conversationId)
      deps.onQueueChanged(conversationId)
    } catch {
      // 会话已删除 / 存储不可用：不覆盖原始错误。
    }
    deps.log?.(`队列泵失败（${conversationId}）`, err)
    return { started: false }
  } finally {
    deps.dispatching.delete(conversationId)
    const pending = pendingPumps.get(conversationId)
    if (pending) {
      pendingPumps.delete(conversationId)
      queueMicrotask(() => {
        // If the just-started turn is still active, its own finish hook will pump again.
        if (!deps.isRunning(conversationId)) {
          void dispatchConversationQueue(conversationId, pending, deps)
        }
      })
    }
  }
}
