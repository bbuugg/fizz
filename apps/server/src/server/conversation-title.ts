/**
 * 会话标题的**调度**（服务端）：首轮自动命名。
 *
 * 分工：`@fizz/agent` 的 `conversation-title.ts` 只负责「怎么问模型、怎么清洗」，
 * 这里负责「什么时候问、用哪档模型、写回前怎么防覆盖」。
 *
 * 四条硬口径：
 * 1. **落盘先截断、后台再润色**：`beginTurnUserMessage` 已经把首条消息的截断文本写进
 *    标题（立刻有名字），这里生成完只覆盖它 —— 所以会话从「新会话」直接变成截断名，
 *    再变成模型名，没有空窗。
 * 2. **写入不 bump `updatedAt`**：标题是晚到几百毫秒的润色，不该让会话跳到列表顶部
 *    （`renameConversation(..., { touch: false })`）。
 * 3. **只覆盖仍是占位标题的会话**：用户在这几百毫秒里手改了名，就不能被后台结果盖掉；
 *    生成期间又发了消息 / 换了模型也不重排（同一会话同时只排一次）。
 * 4. **标题生成模型没选就整个不跑**：设置里那一项就是开关，内置 / ACP 会话同一口径；
 *    不发请求、不回落会话自己的模型。
 *
 * 不阻塞对话，但要在后台任务与应用日志里留下状态和原因，不能再只往控制台写异常。
 */
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { buildConversationTitlePrompt, generateConversationTitle, sanitizeConversationTitle } from '@fizz/agent'
import { abortAcpTurn, runAcpAgent } from '@fizz/acp'
import { splitPasteBlocks } from '@fizz/agent/paste-block'
import { withModelApiStyle } from '@fizz/workspace/model-settings'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import { appLog } from '@fizz/workspace'
import { domain } from './state'
import { acpProbeCwd } from './acp-probe'
import { startBackgroundTask } from './background-tasks'

/** 用一次性 ACP 会话生成标题：不弹审批、不注持久会话 MCP，跑完立刻回收进程。 */
async function generateTitleViaAcp(opts: {
  acpAgentId: string
  acpModelId?: string
  workspace: AgentWorkspace
  userText?: string
  fileNames?: string[]
  abortSignal: AbortSignal
}): Promise<string | undefined> {
  const acpAgent = domain.resolveAcpAgent(opts.acpAgentId)
  const { system, prompt } = buildConversationTitlePrompt({
    ...(opts.userText ? { userText: opts.userText } : {}),
    ...(opts.fileNames?.length ? { fileNames: opts.fileNames } : {})
  })
  if (!prompt) return undefined
  const conversationId = `probe::title-${randomUUID()}`
  let output = ''
  try {
    const result = await runAcpAgent({
      workspace: opts.workspace,
      history: [{ id: randomUUID(), role: 'user', createdAt: Date.now(), parts: [{ type: 'text', text: `${system}\n\n${prompt}` }] }],
      agent: acpAgent,
      conversationId,
      requestId: randomUUID(),
      mcpServers: [],
      browserEnabled: false,
      collaborationEnabled: false,
      signal: opts.abortSignal,
      ...(opts.acpModelId ? { modelId: opts.acpModelId } : {}),
      onEvent: (event) => {
        if (event.type === 'text-delta') output += event.delta
      }
    })
    if (result.finishReason !== 'done') throw new Error(`ACP 标题生成未正常结束（${result.finishReason}）`)
    return sanitizeConversationTitle(output)
  } finally {
    abortAcpTurn(acpAgent.id, conversationId)
  }
}

/** 同一会话同时只排一次（也防重复排程） */
const inFlight = new Set<string>()

/** ACP 的 messages 恒为空，只在默认标题尚未消费时认作首轮。返回值须与实际落盘一致。 */
export function initialConversationTitle(
  conversation: AgentConversation,
  userText?: string,
  fileNames: string[] = []
): string | undefined {
  const firstTurn = conversation.backend === 'acp'
    ? conversation.title === '新会话'
    : conversation.messages.length === 0
  if (!firstTurn) return undefined
  const text = (titleTextOf(userText ?? '').trim() || fileNames[0] || '').replace(/\s+/g, ' ')
  return [...text].slice(0, 30).join('') || undefined
}

/**
 * 标题只取**人写的那部分**：粘贴块的围栏行（前端 `composer-doc.ts` 写出的
 * ` ```pasted-text ` / 收尾围栏）不能进标题，否则首条消息是「一大段粘进来的原文」时，
 * 侧栏标题就是 `` ```pasted-text 第一行… ``。
 *
 * 复用 contracts 的文本协议，不依赖前端包（`@fizz/agent-kit`）：
 * 围栏内的原文仍按普通正文参与截断，后面那句 `\s+ → 空格` 会把它压成一行。
 */
function titleTextOf(text: string): string {
  return splitPasteBlocks(text).map((segment) => segment.text).join('\n')
}

export interface AutoConversationTitleInput {
  conversationId: string
  /** 首轮落盘时写下的占位标题（截断文本）：完成时只有标题仍是它才覆盖 */
  placeholder: string
  /** 这一轮的用户文本与附件名（比回读会话更准：消息可能刚被插话改过） */
  userText?: string
  fileNames?: string[]
}

/**
 * 首轮写完用户消息后调一次：**不 await、不抛**。
 *
 * 调用点已用 `initialConversationTitle` 判定首轮。没选模型整体关闭；配置失效与请求
 * 失败则记为失败任务，不回落会话模型。任务可取消，且不受聊天连接 / 轮次结束影响。
 */
export function scheduleConversationTitle(input: AutoConversationTitleInput): void {
  const { conversationId } = input
  try {
    if (inFlight.has(conversationId)) return
    const before = domain.getConversation(conversationId)
    if (!before || before.title !== input.placeholder) return
    const setting = domain.getConversationTitleModel()
    if (!setting) return
    inFlight.add(conversationId)

    startBackgroundTask({
      sessionId: conversationId,
      kind: 'conversation-title',
      title: '生成会话标题',
      detail: input.placeholder,
      run: async (signal, log) => {
        let apiKey: string | undefined
        const targetLabel = setting.acpAgentId ? `acp:${setting.acpAgentId}` : `${setting.configId}/${setting.modelId}`
        const context = `conversation=${conversationId} backend=${before.backend ?? 'builtin'} model=${targetLabel}`
        log(`开始生成标题：${context}`)
        // 整项任务（含 SDK 重试 / 纠正重问）共用一个超时，避免上游挂住时永久占位。
        const abortSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
        try {
          let title: string | undefined
          if (setting.acpAgentId !== undefined) {
            const targetWs = domain.getWorkspace(before.workspaceId)
            const cwd = targetWs?.path && !targetWs.remote ? targetWs.path : (acpProbeCwd() || homedir())
            const workspace: AgentWorkspace = targetWs?.path && !targetWs.remote
              ? targetWs
              : domain.listWorkspaces().find(w => w.path === cwd) ?? { id: before.workspaceId, name: 'title', path: cwd, createdAt: 0, updatedAt: 0 }
            title = await generateTitleViaAcp({
              acpAgentId: setting.acpAgentId,
              ...(setting.acpModelId ? { acpModelId: setting.acpModelId } : {}),
              workspace: { ...workspace, path: cwd },
              ...(input.userText ? { userText: input.userText } : {}),
              ...(input.fileNames?.length ? { fileNames: input.fileNames } : {}),
              abortSignal
            })
          } else {
            const modelConfig = domain.resolveModelConfig(setting.configId, setting.modelId)
            apiKey = modelConfig.apiKey
            title = await generateConversationTitle({
              model: withModelApiStyle(modelConfig),
              abortSignal,
              ...(input.userText ? { userText: input.userText } : {}),
              ...(input.fileNames?.length ? { fileNames: input.fileNames } : {})
            })
          }
          abortSignal.throwIfAborted()
          if (!title) throw new Error('标题模型未返回可用标题（空内容或答非所问），已保留原始标题')

          // 取消 / 超时 / 用户改名 / 删除会话之后，迟到结果绝不能写回。
          const latest = domain.getConversation(conversationId)
          if (!latest || latest.title !== input.placeholder) {
            log('会话已删除或标题已修改，忽略生成结果')
            return
          }
          if (title !== input.placeholder) domain.renameConversation(latest.id, title, { touch: false })
          log('标题生成完成')
        } catch (err) {
          if (signal.aborted) throw err
          const raw = abortSignal.aborted
            ? '标题生成超时（60 秒），已保留原始标题'
            : err instanceof Error ? err.message : String(err)
          // 不记录原始 SDK 异常对象（可能包含请求头 / 请求体）；已知密钥也从消息中移除。
          const message = (apiKey ? raw.replaceAll(apiKey, '[redacted]') : raw).slice(0, 1000)
          appLog.warn('agent', '自动命名会话失败，已保留原始标题', `${context}\n${message}`)
          console.error(`[server] 自动命名会话失败：${context} ${message}`)
          throw new Error(message)
        } finally {
          inFlight.delete(conversationId)
        }
      }
    })
  } catch (err) {
    inFlight.delete(conversationId)
    console.error('[server] 自动命名任务登记失败：', err)
    appLog.error(
      'agent',
      '自动命名任务登记失败',
      err instanceof Error ? (err.stack ?? err.message) : String(err)
    )
  }
}
