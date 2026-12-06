/**
 * 会话标题生成用的模型（全局一份）：GET / POST `/api/system/conversation-title`。
 *
 * GET  → `ConversationTitleModelSetting | null`（`null` = 没选，标题生成关闭）
 * POST → body `{ configId: string | null; modelId?: string }`，返回归一化后的同一形状
 *
 * 这一项就是开关：传 `null` 关掉自动命名，不选则内置 / ACP 会话都不生成标题。
 *
 * 为什么单独一条路径而不并进 `/api/system/settings`：那条是**系统监控总开关**
 * （还牵着采样器的启停），语义完全不同；混在一起以后会让人以为关监控会连标题一起关。
 */
import type { ConversationTitleModelSetting } from '@fizz/contracts'
import { domain } from '@/lib/server/state'
import { parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(): Promise<Response> {
  return Response.json(domain.getConversationTitleModel())
}

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<{
    configId?: string | null
    modelId?: string | null
  }>(request)
  const configId = typeof body?.configId === 'string' ? body.configId.trim() : ''
  const modelId = typeof body?.modelId === 'string' ? body.modelId.trim() : ''
  // 两半缺一 / 显式传 null = 清除（关闭标题生成）：不保留半份悬空配置
  const next: ConversationTitleModelSetting | null =
    configId && modelId ? { configId, modelId } : null
  return Response.json(domain.saveConversationTitleModel(next))
}
