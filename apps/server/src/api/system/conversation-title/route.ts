/**
 * 会话标题生成用的模型（全局一份）：GET / POST `/api/system/conversation-title`。
 *
 * GET  → `ConversationTitleModelSetting | null`（`null` = 没选，标题生成关闭）
 * POST → body `{ configId?, modelId?, acpAgentId?, acpModelId? }`（或传 `{ configId: null }` 关闭），
 *        经 `normalizeConversationTitleModel` 收敛后落盘
 *
 * 这一项就是开关：传 null / 空 = 关掉自动命名，不选则内置 / ACP 会话都不生成标题。
 *
 * 为什么单独一条路径而不并进 `/api/system/settings`：那条是**系统监控总开关**
 * （还牵着采样器的启停），语义完全不同；混在一起以后会让人以为关监控会连标题一起关。
 */
import { normalizeConversationTitleModel } from '@fizz/contracts'
import { domain } from '@/lib/server/state'
import { parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(): Promise<Response> {
  return Response.json(domain.getConversationTitleModel())
}

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<Record<string, unknown>>(request)
  const next = normalizeConversationTitleModel(body ?? { configId: null })
  return Response.json(domain.saveConversationTitleModel(next))
}
