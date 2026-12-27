/**
 * 压缩上下文：POST /api/chat/compact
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
import { createAppContext, HOOKS, HooksService, withPluginCallContext } from '@fizz/plugin'
import { getLanguage } from '@fizz/i18n'
import { discoverChatPlugins, serverPiExtensionDir } from '@/lib/server/plugin-roots'
import { getPluginRuntime } from '@/lib/server/plugin-runtime'
import type { ChatStreamFrame } from '@fizz/contracts/agent-api'
import {
  compactContext,
  compactionTailBudget,
  compactionTargetTokens,
  defaultContextWindowFromEnv,
  resolveModel,
  modelUserMessageIds,
  toModelMessageGroups
} from '@fizz/agent'
import { PI_TURN_STATE, resolveEffectiveContextWindow, withModelApiStyle } from '@fizz/contracts/types'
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
  const contextWindow = resolveEffectiveContextWindow(
    modelConfig.models,
    modelConfig.model,
    conversation.contextWindow,
    defaultContextWindowFromEnv()
  )
  // 手动压缩不装配本轮工具与系统提示词；完整预算校验必须复用最近一次内置 Agent 上报的固定开销。
  const knownBaseTokens = [...conversation.messages].reverse().find(
    (message) => message.role === 'assistant' && message.contextUsage?.base !== undefined
  )?.contextUsage?.base
  if (knownBaseTokens === undefined) {
    return jsonError(409, '当前会话还没有固定上下文开销估算，请先发送一轮消息后再手动压缩。')
  }
  const baseTokens = knownBaseTokens

  const requestId = `compact-${randomUUID()}`

  return createSSEStream(request, async (writer) => {
    const send = (frame: ChatStreamFrame): Promise<void> =>
      writer.write({ event: frame.type, data: JSON.stringify(frame) })

    const ctx = createAppContext()
    const hooks = new HooksService(ctx)
    try {
      // 手动压缩没有 turn context。只投影摘要钩子，不装配工具、提示词或其他工作区的服务。
      const workspace = domain.getWorkspace(conversation.workspaceId)
      if (workspace && !workspace.container) {
        const descriptors = await discoverChatPlugins({ remote: !!workspace.remote }).catch(error => {
          console.warn('[compact] 插件发现失败，使用默认压缩', error)
          return []
        })
        for (const descriptor of descriptors) {
          try {
            const runtime = await getPluginRuntime(descriptor)
            for (const entry of runtime.hooks.entries()) {
              if (entry.name === HOOKS.contextCompact) hooks.on(entry.name, entry.listener)
            }
          } catch (error) {
            console.warn(`[compact] 跳过插件 ${descriptor.id}`, error)
          }
        }
      }
      const groups = await toModelMessageGroups(conversation.messages)
      const messages = groups.flat()
      const prefs = agentPrefs()
      /** 摘要块已经立出来了（空首帧已发）：之后失败要用 compaction-abort 把它撤掉 */
      let started = false
      let reported = false
      let piState: string | undefined
      const result = await withPluginCallContext({
        language: getLanguage() === 'en' ? 'en' : 'zh',
        ...(workspace ? { workspace: { path: workspace.path, name: workspace.name, remote: !!workspace.remote } } : {})
      }, () => compactContext({
        plugin: { hooks, reason: 'manual', engine: conversation.builtinEngine ?? 'native', conversationId: conversation.id },
        signal: request.signal,
        ...(conversation.builtinEngine === 'pi' ? { piModel: withModelApiStyle(modelConfig), piWindow: contextWindow,
          piSession: { id: conversation.id, history: conversation.messages, extensionDir: serverPiExtensionDir(),
            onSave: state => { piState = state } } } : {}),
        model: resolveModel(withModelApiStyle(modelConfig)) as never,
        messages,
        // Native 和附件兼容路径使用这些预算；Pi 文本路径与自动压缩共用 withPiCompaction。
        maxTailTokens: compactionTailBudget(
          contextWindow,
          prefs.compactionTarget,
          baseTokens,
          prefs.compactionMaxOutputTokens,
          prefs.compactionSafetyMargin,
          prefs.compactionThreshold
        ),
        maxContextTokens: compactionTargetTokens(
          contextWindow,
          prefs.compactionTarget,
          prefs.compactionThreshold
        ),
        baseTokens,
        maxOutputTokens: prefs.compactionMaxOutputTokens,
        safetyMarginTokens: prefs.compactionSafetyMargin,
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
        },
        onFailure: (message) => {
          reported = true
          void send({ type: 'event', requestId, event: { type: 'error', message } })
        }
      }))
      if (!result) {
        if (!reported) await send({ type: 'event', requestId, event: { type: 'error', message: getLanguage() === 'en' ? 'Unable to compact context. The original history was preserved.' : '未能压缩上下文，已保留原始历史。' } })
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
       * `used` 取压缩后消息估算加最近一次已知 base。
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
          { ...buildAssistantMessage({
            parts: [{
              type: 'compaction-summary',
              text: result.text,
              before: result.beforeTokens,
              after: result.afterTokens,
              ...anchors
            }],
            id: body.assistantMessageId,
            contextUsage
          }), ...(piState ? { [PI_TURN_STATE]: piState } : {}) }
        ]
      )
      await send({ type: 'end', requestId, finishReason: 'done' })
    } catch {
      await send({ type: 'end', requestId, finishReason: 'error' })
    } finally {
      await ctx.dispose()
    }
  })
}
