/**
 * 手动压缩上下文：POST /api/chat/compact
 *
 * 与自动压缩共用 `packages/agent` 的 `compactContext` —— 唯一的区别是触发条件由人点按钮。
 * 摘要逐帧走 SSE（前端复用思考条渲染，只有图标和标题不同），结束后落一条只含
 * `compaction-summary` part 的助手消息；下一轮 `toModelMessages` 会以它为锚点截断历史
 * 并注入摘要，所以刷新后依然生效。一轮长任务占满窗口时切点会落进这一轮内部
 * （见 `splitForCompaction`），锚点随之记成 `compactedThrough`。
 *
 * ⚠️ 帧协议与 `/api/chat` 完全一致（`ChatStreamFrame`），前端因此可以复用 `applyEvent`
 * 和整套帧合批。这里不注册 chat run（没有插话 / 审批 / 续跑语义），断线即停。
 */
import { randomUUID } from 'node:crypto'
import type { ChatStreamFrame } from '@fizz/contracts/agent-api'
import {
  compactContext,
  compactionTailBudget,
  defaultContextWindowFromEnv,
  resolveModel,
  modelUserMessageIds,
  toModelMessageGroups
} from '@fizz/agent'
import { resolveContextWindow, withModelApiStyle } from '@fizz/contracts/types'
import { createSSEStream } from '@/app/api/_lib/sse'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { buildAssistantMessage } from '@/lib/server/assistant-message'
import { agentPrefs } from '@/lib/server/prefs'
import { domain } from '@/lib/server/state'

interface CompactInput {
  conversationId: string
  /** 落盘用的助手消息 id（客户端给，收尾刷新时不重挂载） */
  assistantMessageId?: string
}

export async function POST(request: Request) {
  const body = await parseJsonBody<CompactInput>(request)
  if (!body?.conversationId) return jsonError(400, '缺少 conversationId')

  const conversation = domain.getConversation(body.conversationId)
  if (!conversation) return jsonError(404, '会话不存在')
  if (conversation.backend === 'acp') {
    return jsonError(400, '外部 Agent 会话由 agent 自己管理上下文，不支持手动压缩')
  }
  if (!conversation.configId || !conversation.modelId) {
    return jsonError(400, '会话还没有选择模型')
  }
  const modelConfig = domain.resolveModelConfig(conversation.configId, conversation.modelId)
  const contextWindow = resolveContextWindow(
    modelConfig.models,
    modelConfig.model,
    defaultContextWindowFromEnv()
  )
  // 手动压缩不装配本轮工具与系统提示词；复用最近一次内置 Agent 上报的固定开销估算，
  // 让尾部预算与压缩后的圆环尽量贴近自动压缩口径。尚无历史测量时退回消息部分估算。
  const knownBaseTokens = [...conversation.messages].reverse().find(
    (message) => message.role === 'assistant' && message.contextUsage?.base !== undefined
  )?.contextUsage?.base
  const baseTokens = knownBaseTokens ?? 0

  const requestId = `compact-${randomUUID()}`

  return createSSEStream(async (writer) => {
    const send = (frame: ChatStreamFrame): Promise<void> =>
      writer.write({ event: frame.type, data: JSON.stringify(frame) })

    try {
      const groups = await toModelMessageGroups(conversation.messages)
      const messages = groups.flat()
      const prefs = agentPrefs()
      /** 摘要块已经立出来了（空首帧已发）：之后失败要用 compaction-abort 把它撤掉 */
      let started = false
      const result = await compactContext({
        model: resolveModel(withModelApiStyle(modelConfig)) as never,
        messages,
        keepRecent: prefs.compactionKeepRecent,
        // 复用最近一次记录的 base 估算；没有历史测量时退回消息部分预算
        maxTailTokens: compactionTailBudget(contextWindow, prefs.compactionThreshold, baseTokens),
        userMessageIds: modelUserMessageIds(conversation.messages, groups),
        // 与自动压缩同一套首帧：请求一发出就立起「正在压缩」块，不等摘要的第一个字
        onStart: (before) => {
          started = true
          void send({
            type: 'event',
            requestId,
            event: { type: 'compaction-delta', delta: '', before }
          })
        },
        onDelta: (delta) => {
          void send({
            type: 'event',
            requestId,
            event: { type: 'compaction-delta', delta }
          })
        }
      })
      if (!result) {
        if (started) await send({ type: 'event', requestId, event: { type: 'compaction-abort' } })
        await send({ type: 'end', requestId, finishReason: 'error' })
        return
      }
      const anchors = {
        retainedFrom: result.retainedFrom,
        ...(result.compactedThrough ? { compactedThrough: result.compactedThrough } : {}),
        ...(result.tailBudgetMet !== undefined ? { tailBudgetMet: result.tailBudgetMet } : {})
      }
      await send({
        type: 'event',
        requestId,
        event: { type: 'compaction-end', after: result.afterTokens, ...anchors }
      })
      /**
       * 压缩完立刻同步圆环：手动压缩不跑 agent，没有工具步骤边界去推 `context-usage`，
       * 不补这一帧的话圆环会一直显示压缩前的高占用。
       *
       * `used` 取压缩后消息估算加最近一次已知 base；没有历史 base 时只表示消息部分估算。
       * 刷新后由落盘消息上的 `contextUsage` 继续显示同一个数。
       */
      const contextUsage = {
        used: baseTokens + result.afterTokens,
        size: contextWindow,
        ...(knownBaseTokens !== undefined ? { base: knownBaseTokens } : {})
      }
      await send({
        type: 'event',
        requestId,
        event: { type: 'context-usage', ...contextUsage }
      })
      domain.appendMessages(
        conversation.id,
        [
          buildAssistantMessage({
            parts: [{
              type: 'compaction-summary',
              text: result.text,
              before: result.beforeTokens,
              after: result.afterTokens,
              ...anchors
            }],
            id: body.assistantMessageId,
            contextUsage
          })
        ]
      )
      await send({ type: 'end', requestId, finishReason: 'done' })
    } catch {
      await send({ type: 'end', requestId, finishReason: 'error' })
    }
  })
}
