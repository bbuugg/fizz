/**
 * acp 会话的**其它 configOptions**（`permission_mode` / `sandbox` / `multitask` 这类
 * 语义由 agent 自定义的项）。
 *
 * POST /api/acp/agents/:id/config-option  { conversationId, configId, value }  → 切换
 *
 * 与 `thought-level` 路由同形：只操作**已激活**的会话（进程活着），成功后把用户选的值
 * 持久化到会话配置（`acpOptions` 里对应项的 `current` = 用户意图），下一轮发送前按它下发。
 */
import { getAcpSessionSnapshot, setAcpSessionConfigOption } from '@fizz/acp'
import { domain } from '@/lib/server/state'
import { acpMcpServers } from '@/lib/server/acp-mcp'
import { mergeAcpOptions, refreshAcpSessionState } from '@/lib/server/acp-session-state'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const body = await parseJsonBody<{
    conversationId?: string
    configId?: string
    value?: unknown
  }>(request)
  if (!body?.conversationId || !body?.configId) {
    return jsonError(400, '缺少 conversationId 或 configId')
  }
  if (typeof body.value !== 'string' && typeof body.value !== 'boolean') {
    return jsonError(400, 'value 必须是字符串或布尔值')
  }
  const conversationId = body.conversationId
  const configId = body.configId
  const value = body.value
  // 未激活就切换 → 自动激活（与 mode / thought-level 路由同一套，见那边注释）
  const conversation = domain.getConversation(conversationId)
  if (!conversation) return jsonError(404, '会话不存在')
  if (conversation.backend !== 'acp' || conversation.configId !== id) {
    return jsonError(409, '会话已切换 Agent，请刷新后重试')
  }
  const workspace = domain.getWorkspace(conversation.workspaceId)
  const agent = domain.listAcpAgents().find((a) => a.id === id)
  const activate =
    conversation?.backend === 'acp' && conversation.configId === id && workspace && agent
      ? {
          agent,
          workspacePath: workspace.path,
          modelId: conversation.modelId,
          mcpServers: acpMcpServers(domain.listMcpServers(), conversation.mcpServerIds),
          browserEnabled: conversation.browserSettings?.enabled === true,
          collaborationEnabled: conversation.collaborationEnabled === true,
          ...(conversation.acpSessionId ? { loadSessionId: conversation.acpSessionId } : {})
        }
      : undefined
  const result = await setAcpSessionConfigOption(id, conversationId, configId, value, activate)
  if (result.ok) {
    // 外部请求期间会话可能已切换 / 删除；不能将旧 Agent 的结果写入新的活动绑定。
    const current = domain.getConversation(conversationId)
    if (!current) return jsonError(404, '会话不存在')
    if (current.backend !== 'acp' || current.configId !== id) {
      return jsonError(409, '会话已切换 Agent，请刷新后重试')
    }
    // 持久化用户选的值（清单以 agent 当前广告的为准，`current` 记用户意图）
    const snap = getAcpSessionSnapshot(id, conversationId)
    if (snap) {
      domain.setAcpSessionState(conversationId, {
        acpOptions: {
          options: (mergeAcpOptions(current.acpOptions, snap.options, snap.configOptionsKnown)?.options ?? []).map((option) =>
            option.configId === configId ? { ...option, current: value } : option
          )
        }
      })
    }
    refreshAcpSessionState(conversationId, id)
  }
  return Response.json(result)
}
