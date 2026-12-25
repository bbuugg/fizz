/**
 * 通用会话续轮端口的宿主实现（`ctx.turns`）。
 *
 * 插件提供每轮内容，通用调度器负责检查点与预算。续轮前重新检查本机内置 Agent、
 * 完全访问权限、已选模型、插件仍启用、无活动轮次、待发送队列为空、用户消息优先、
 * 取消 / 降权立即中止，并复用正常 `startTurn` 链路。
 */
import type { PluginDescriptor, PluginTurnInput, PluginTurnResult, PluginTurnsService } from '@fizz/plugin'
import { domain } from './state'
import { discoverServerPlugins } from './plugin-roots'
import { abortRun, findActiveByConversation } from './chat-run'
import { agentPrefs } from './prefs'

function conversationMessages(conversationId: string) {
  return domain.getConversation(conversationId)?.messages ?? []
}

function lastUserId(conversationId: string): string | undefined {
  return conversationMessages(conversationId).findLast((message) => message.role === 'user')?.id
}

async function validateFor(owner: Pick<PluginDescriptor, 'id'>, conversationId: string): Promise<void> {
  const conversation = domain.getConversation(conversationId)
  if (!conversation) throw new Error('会话不存在 / Conversation not found')
  const workspace = domain.getWorkspace(conversation.workspaceId)
  if (!workspace || workspace.removedAt || workspace.remote || workspace.container || conversation.backend !== 'builtin') {
    throw new Error('长任务首期只支持本机内置 Agent / Tasks require a local built-in Agent')
  }
  if (agentPrefs().permissionMode !== 'full') {
    throw new Error('长任务需要完全访问权限，请先切换权限档 / Full access is required')
  }
  if (!conversation.configId || !conversation.modelId) throw new Error('请先选择模型 / Select a model first')
  domain.resolveModelConfig(conversation.configId, conversation.modelId)
  const descriptors = await discoverServerPlugins()
  const found = descriptors.find((item) => item.id === owner.id && item.enabled)
  if (!found) throw new Error('插件已停用或删除 / Plugin disabled or removed')
  if (findActiveByConversation(conversationId)) throw new Error('请等当前轮结束后再继续 / Wait for the current turn')
  if (domain.getConversationQueue(conversationId).length) {
    throw new Error('用户消息优先，任务已暂停 / User messages take priority; task paused')
  }
}

export function createPluginTurnsService(descriptor: Pick<PluginDescriptor, 'id'>): PluginTurnsService {
  /** 每个会话最近一次任务注入的 user 消息 id（用来识别任务间隙用户插话） */
  const expectedUsers = new Map<string, string>()

  return {
    async validate(conversationId) {
      await validateFor(descriptor, conversationId)
    },

    async run(input: PluginTurnInput): Promise<PluginTurnResult> {
      if (input.signal?.aborted) throw new Error('任务已取消 / Task canceled')
      await validateFor(descriptor, input.conversationId)
      const currentLast = lastUserId(input.conversationId) ?? ''
      if (input.resetUserBaseline) {
        expectedUsers.set(input.conversationId, currentLast ?? '')
      } else {
        const expected = expectedUsers.get(input.conversationId)
        if (expected !== undefined && currentLast !== expected) {
          throw new Error('用户消息优先，任务已暂停 / User messages take priority; task paused')
        }
        if (expected === undefined) expectedUsers.set(input.conversationId, currentLast ?? '')
      }

      const { startTurn } = await import('./chat-turn')
      let settle!: () => void
      const settled = new Promise<void>((resolve) => {
        settle = resolve
      })
      const suffix = crypto.randomUUID()
      const userMessageId = `task-user-${descriptor.id}-${suffix}`
      const assistantMessageId = `task-${descriptor.id}-${suffix}`
      const expected = expectedUsers.get(input.conversationId) ?? ''
      const started = await startTurn(
        {
          conversationId: input.conversationId,
          text: input.text,
          userMessageId,
          assistantMessageId,
          permissionMode: 'full',
          ...(input.maxOutputTokens !== undefined
            ? { maxOutputTokens: Math.max(1, Math.floor(input.maxOutputTokens)) }
            : {})
        },
        {
          guard: () =>
            !(input.signal?.aborted ?? false) &&
            agentPrefs().permissionMode === 'full' &&
            !domain.getConversationQueue(input.conversationId).length &&
            ((lastUserId(input.conversationId) ?? '') === expected || lastUserId(input.conversationId) === userMessageId),
          plugins: input.plugin ? [{ plugin: input.plugin }] : [],
          onSettled: settle,
          onRun: (run) => {
            const abort = (): void => {
              abortRun(run)
            }
            input.signal?.addEventListener('abort', abort, { once: true })
            if (input.signal?.aborted) abort()
            void run.done.finally(() => input.signal?.removeEventListener('abort', abort))
          }
        }
      )
      if (!started.ok) throw new Error(started.message)
      expectedUsers.set(input.conversationId, userMessageId)
      await started.run.done
      await settled

      // 插话会把助手消息分段，usage 在最后一段，不能只看基准 id。
      const messages = conversationMessages(input.conversationId)
      const userIndex = messages.findIndex((message) => message.id === userMessageId)
      let tokens = 0
      for (const message of messages.slice(userIndex + 1)) {
        if (
          message.role === 'user' &&
          !started.run.frames.some(
            (frame) => frame.event?.type === 'user-injected' && frame.event.message.id === message.id
          )
        ) {
          break
        }
        if (message.role === 'assistant') tokens += message.usage?.totalTokens ?? 0
      }
      const userIntervened =
        lastUserId(input.conversationId) !== userMessageId ||
        started.run.frames.some((frame) => frame.event?.type === 'user-injected') ||
        !!findActiveByConversation(input.conversationId) ||
        domain.getConversationQueue(input.conversationId).length > 0
      return {
        finishReason: started.run.finishReason ?? 'error',
        permissionMode: started.run.permissionMode,
        tokens,
        userIntervened
      }
    }
  }
}
