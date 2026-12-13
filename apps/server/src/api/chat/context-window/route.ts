/**
 * 运行中改上下文窗口：POST /api/chat/context-window
 *
 * 滑块松手时会话配置已经落盘（下一轮生效）；这条请求只改**正在跑的那一条 run** 的活窗口。
 * `runAgent` 拿 `getContextWindow` 在每个步骤边界现取 —— 下一次压缩判定与
 * `context-usage.size` 就按新值走，不必等这一轮结束后下一轮。
 *
 * 形状照抄 `chat/permission`：SSE 只有下行，轮中改设置必须另开一条上行请求。
 * 幂等：run 不存在 / 已结束 / 不是内置 Agent = `{ updated: false }`，不报错。
 */
import { MIN_CONTEXT_WINDOW } from '@fizz/contracts/types'
import { defaultContextWindowFromEnv } from '@fizz/agent'
import type { ContextWindowSetInput, ContextWindowSetResult } from '@fizz/contracts/agent-api'
import { getRun } from '@/lib/server/chat-run'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request) {
  const body = await parseJsonBody<ContextWindowSetInput>(request)
  // parseJsonBody 只保证是合法 JSON：1 / true / "x" / [] 也过得来。
  // 先确认是普通对象再做字段校验 —— `in` 运算符的右侧必须是对象，否则抛 TypeError 被兜成 500。
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonError(400, '请求体不是合法 JSON')
  }
  if (
    typeof body.requestId !== 'string' ||
    !('contextWindow' in body) ||
    (body.contextWindow !== null &&
      (typeof body.contextWindow !== 'number' ||
        !Number.isFinite(body.contextWindow) ||
        body.contextWindow <= 0))
  ) {
    return jsonError(400, '缺少 requestId 或合法的 contextWindow')
  }

  const run = getRun(body.requestId)
  // ACP 没有 server 侧窗口；已结束的 run 也没有活值可改
  if (!run || run.finishedAt !== undefined || run.contextWindow === undefined) {
    return Response.json({ updated: false } satisfies ContextWindowSetResult)
  }

  // null = 恢复模型上限：分母由服务端解析（客户端未必拿到 FIZZ_CONTEXT_BUDGET 兜底值）
  if (body.contextWindow === null) {
    run.contextWindow = run.contextWindowMax ?? defaultContextWindowFromEnv()
  } else {
    const max = run.contextWindowMax ?? Number.POSITIVE_INFINITY
    run.contextWindow = Math.min(max, Math.max(MIN_CONTEXT_WINDOW, Math.round(body.contextWindow)))
  }
  if (run.updateContextWindow) {
    try {
      const updated = await run.updateContextWindow(run.contextWindow)
      return Response.json({ updated } satisfies ContextWindowSetResult)
    } catch (err) {
      console.warn('[server] 容器上下文窗口更新失败：', err)
      return jsonError(502, '容器上下文窗口更新失败，请稍后重试')
    }
  }
  return Response.json({ updated: true } satisfies ContextWindowSetResult)
}
