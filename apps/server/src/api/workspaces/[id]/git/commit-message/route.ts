/** POST /api/workspaces/:id/git/commit-message。只返回草稿，不调用 Agent 或 Git 写操作。 */
import { generateGitCommitMessage, resolveModel } from '@fizz/agent'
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
  const { taskId, conversationId, configId, modelId } = body
  if (typeof configId !== 'string' || !configId.trim() || typeof modelId !== 'string' || !modelId.trim()) {
    return jsonError(400, '请选择内置模型')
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
        // SDK 异常可能带请求头和完整 diff，不能原样落入任务日志。
        let message: string
        try {
          const config = domain.resolveModelConfig(configId, modelId)
          message = await generateGitCommitMessage({
            model: resolveModel(withModelApiStyle(config)),
            language: domain.getLanguage(),
            context: staged.context,
            abortSignal
          })
        } catch {
          throw new Error('生成提交信息失败，请检查模型配置后重试')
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
