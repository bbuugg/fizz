/**
 * 置顶 / 取消置顶会话：PATCH /api/conversations/:id/pin（body: { pinned }）。
 *
 * 置顶只是给会话打一个 `pinnedAt` 时间戳，**不删数据、不停运行中的一轮、不动 `updatedAt`**
 * —— 它只影响侧栏时间线的排序（先置顶时间倒序、再更新时间倒序）。重复置顶刷新时间戳。
 *
 * 应答回**整份会话清单**（与归档 / 重命名 / 删除一致）：前端 store 直接
 * `set({ conversations })`，跨标签页仍由全局状态 WS 的 `conversations` 快照同步。
 */
import type { ConversationPinInput } from '@fizz/contracts/agent-api'
import { domain } from '@/lib/server/state'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const body = await parseJsonBody<ConversationPinInput>(request)
  if (!body || typeof body.pinned !== 'boolean') {
    return jsonError(400, '缺少 pinned（布尔）')
  }
  try {
    domain.setConversationPinned(id, body.pinned)
    return Response.json(domain.listConversations())
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
