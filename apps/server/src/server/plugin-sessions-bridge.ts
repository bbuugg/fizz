/**
 * 宿主给插件 `ctx.sessions` 的只读桥接实现。
 *
 * 这里只做**原始字段搬运与轻量过滤**，不做任何指标聚合、费用计算或业务口径推断；
 * 数据来自 `AgentDomain`（内存索引 + `readConversation` 按需读历史文件，不把冷会话永久装回内存）。
 */
import type {
  ListConversationsOptions,
  MessageFactsQuery,
  SessionMessageFact,
  SessionsHostBridge
} from '@fizz/plugin'
import { domain } from './state'

/** 单次查询最多扫描的会话数 / 产出的消息事实条数（防一次 RPC 把内存与 IPC 撑爆） */
const MAX_SCANNED_CONVERSATIONS = 10_000
const MAX_MESSAGE_FACTS = 200_000

export function createHostSessionsBridge(): SessionsHostBridge {
  return {
    listWorkspaces: () => domain.listWorkspaces(),
    listConversations: (options?: ListConversationsOptions) => {
      const all = domain.listConversations()
      if (!options?.workspaceId) return all
      return all.filter((c) => c.workspaceId === options.workspaceId)
    },
    getConversation: async (id: string) => await domain.readConversation(id),
    listMessageFacts: async (query?: MessageFactsQuery): Promise<SessionMessageFact[]> => {
      const since = typeof query?.since === 'number' && Number.isFinite(query.since) ? query.since : undefined
      const until = typeof query?.until === 'number' && Number.isFinite(query.until) ? query.until : undefined
      const wantedIds = Array.isArray(query?.conversationIds) ? new Set(query.conversationIds) : null

      let summaries = domain.listConversations()
      if (wantedIds) summaries = summaries.filter((c) => wantedIds.has(c.id))
      // 会话最后一次更新都早于下界 ⇒ 里面不可能有落在区间内的消息。
      if (since !== undefined) summaries = summaries.filter((c) => c.updatedAt >= since)
      summaries = summaries.slice(0, MAX_SCANNED_CONVERSATIONS)

      const facts: SessionMessageFact[] = []
      // 小并发读历史文件：既别串行拖慢几百条会话，也别一次性把全库读进内存。
      const BATCH = 8
      for (let i = 0; i < summaries.length; i += BATCH) {
        const batch = summaries.slice(i, i + BATCH)
        const conversations = await Promise.all(
          batch.map((c) => domain.readConversation(c.id).catch(() => undefined))
        )
        for (let j = 0; j < batch.length; j++) {
          const summary = batch[j]!
          const conversation = conversations[j]
          if (!conversation) continue
          for (const message of conversation.messages) {
            if (since !== undefined && message.createdAt < since) continue
            if (until !== undefined && message.createdAt >= until) continue
            const usage = message.usage
            const durationMs = usage?.durationMs ?? message.durationMs
            const contextTokens = usage?.contextTokens ?? message.contextUsage?.used
            const toolNames: string[] = []
            let textChars = 0
            for (const part of message.parts) {
              if (part.type === 'tool-call') toolNames.push(part.toolName)
              else if (part.type === 'text') textChars += part.text.length
            }
            const backend = message.agentTarget?.backend ?? summary.backend
            const modelId = message.agentTarget?.modelId ?? summary.modelId
            facts.push({
              id: message.id,
              conversationId: summary.id,
              workspaceId: summary.workspaceId,
              role: message.role,
              createdAt: message.createdAt,
              ...(backend ? { backend } : {}),
              ...(modelId ? { modelId } : {}),
              ...(usage
                ? {
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    totalTokens: usage.totalTokens,
                    ...(usage.cachedInputTokens !== undefined ? { cachedInputTokens: usage.cachedInputTokens } : {}),
                    ...(usage.reasoningTokens !== undefined ? { reasoningTokens: usage.reasoningTokens } : {})
                  }
                : {}),
              ...(typeof contextTokens === 'number' ? { contextTokens } : {}),
              ...(typeof durationMs === 'number' ? { durationMs } : {}),
              toolCalls: toolNames.length,
              toolNames,
              textChars
            })
          }
        }
        if (facts.length >= MAX_MESSAGE_FACTS) {
          facts.length = MAX_MESSAGE_FACTS
          return facts
        }
      }
      return facts
    }
  }
}
