/** POST /api/workspaces/:id/git/commit-message。只返回草稿，不执行 Git 写操作；支持内置模型与 ACP agent。 */
import { randomUUID } from 'node:crypto'
import { cleanCommitSubject, commitSubjectInstructions, generateGitCommitMessage, resolveModel } from '@fizz/agent'
import { abortAcpTurn, runAcpAgent } from '@fizz/acp'
import type { GitCommitMessageInput, GitCommitMessageResult } from '@fizz/contracts/agent-api'
import { withModelApiStyle } from '@fizz/contracts/types'
import { stagedContext } from '@fizz/git'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { domain } from '@/lib/server/state'
import { gitExecFor } from '@/lib/workspace-repo'
import { selectedRoot } from '@/lib/git-repositories'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace?.path) return jsonError(404, '工作区不存在')
  const body = await parseJsonBody<GitCommitMessageInput>(request)
  if (!body || typeof body.taskId !== 'string' || !/^git-message-[\w-]{1,80}$/.test(body.taskId)) {
    return jsonError(400, '无效的任务 ID')
  }
  const { taskId, conversationId } = body
  const acpAgentId = typeof body.acpAgentId === 'string' && body.acpAgentId.trim() ? body.acpAgentId.trim() : undefined
  const acpModelId = typeof body.acpModelId === 'string' && body.acpModelId.trim() ? body.acpModelId.trim() : undefined
  const configId = typeof body.configId === 'string' ? body.configId.trim() : ''
  const modelId = typeof body.modelId === 'string' ? body.modelId.trim() : ''
  if (!acpAgentId && (!configId || !modelId)) {
    return jsonError(400, '请选择内置模型或 ACP agent')
  }
  if (acpAgentId && (workspace.remote || workspace.container)) {
    return jsonError(400, '远端或容器工作区暂不支持用 ACP agent 生成提交信息')
  }
  if (conversationId !== undefined && (typeof conversationId !== 'string' || domain.getConversation(conversationId)?.workspaceId !== id)) {
    return jsonError(400, '会话与工作区不匹配')
  }
  const task = startBackgroundTask({
    id: taskId,
    sessionId: conversationId,
    kind: 'git-commit-message',
    title: '生成提交信息',
    detail: workspace.name,
    run: async (signal, log) => {
      const abortSignal = AbortSignal.any([signal, AbortSignal.timeout(60000)])
      try {
        const root = new URL(request.url).searchParams.has('repo') ? await selectedRoot(workspace, request) : workspace.path
        if (!root) throw new Error('所选仓库不可用，请刷新仓库列表')
        const staged = await stagedContext(root, gitExecFor(workspace), abortSignal, log)
        log('正在根据暂存区生成提交信息')
        // SDK / 外部 agent 异常可能带完整 diff，不能原样落入任务日志。
        let message: string
        try {
          if (acpAgentId) {
            const acpAgent = domain.resolveAcpAgent(acpAgentId)
            // `probe::` 前缀让 ACP 层跳过给持久会话注入 history / browser / workers MCP；
            // 一次性 conversationId 保证多轮之间绝不串上下文，finally 里 abortAcpTurn 回收常驻进程。
            const ephemeralConversationId = `probe::commit-msg-${randomUUID()}`
            let output = ''
            try {
              const result = await runAcpAgent({
                workspace: { ...workspace, path: root },
                history: [{
                  id: randomUUID(),
                  role: 'user',
                  createdAt: Date.now(),
                  parts: [{ type: 'text', text: `${commitSubjectInstructions(domain.getLanguage())}\n\n${staged.context}` }]
                }],
                agent: acpAgent,
                conversationId: ephemeralConversationId,
                requestId: randomUUID(),
                mcpServers: [],
                browserEnabled: false,
                collaborationEnabled: false,
                signal: abortSignal,
                ...(acpModelId ? { modelId: acpModelId } : {}),
                // 不传 requestPermission / requestElicitation：权限请求自动拒绝、追问自动 decline，无人值守不弹卡。
                onEvent: (event) => {
                  if (event.type === 'text-delta') output += event.delta
                }
              })
              if (result.finishReason !== 'done' || abortSignal.aborted) throw new Error(result.finishReason)
              message = cleanCommitSubject(output)
            } finally {
              abortAcpTurn(acpAgent.id, ephemeralConversationId)
            }
          } else {
            const config = domain.resolveModelConfig(configId, modelId)
            message = await generateGitCommitMessage({
              model: resolveModel(withModelApiStyle(config)),
              language: domain.getLanguage(),
              context: staged.context,
              abortSignal
            })
          }
        } catch {
          throw new Error('生成提交信息失败，请检查模型或 ACP agent 配置后重试')
        }
        await staged.check()
        abortSignal.throwIfAborted()
        log('提交信息已生成')
        // `result` 给后台任务详情留存生成结果：面板关掉后重开 / 换重试都能从任务里取回
        return { value: message, result: message }
      } catch (error) {
        if (abortSignal.aborted) throw new Error('生成提交信息超时')
        throw error
      }
    }
  })
  const outcome = await task.wait()
  if (outcome.detached) return Response.json({ detached: true, taskId } satisfies GitCommitMessageResult, { status: 202 })
  if (outcome.status === 'canceled') return Response.json({ canceled: true } satisfies GitCommitMessageResult)
  if (outcome.status !== 'done' || typeof outcome.value !== 'string') {
    return jsonError(500, outcome.error || '生成提交信息失败，请检查模型配置后重试')
  }
  return Response.json({ message: outcome.value } satisfies GitCommitMessageResult)
}
