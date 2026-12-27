/**
 * 会话搜索：POST 确认登记可取消任务，GET ?taskId 等结果。
 * 取消复用 POST /api/background-tasks/:id/cancel，等扫描清理完才返回；不把断连接当取消。
 * 保留 GET ?q 的旧协议供旧客户端使用。静态 /search 路径必须优先于 [id]。
 */
import type { ConversationSearchInput, ConversationSearchStarted } from '@fizz/contracts/agent-api'
import { domain } from '@/lib/server/state'
import { getBackgroundTask, startBackgroundTask } from '@/lib/server/background-tasks'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { fail } from '@/app/api/_lib/http'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50
const SEARCH_ID = /^conversation-search:[A-Za-z0-9_-]{1,100}$/
function searchLimit(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(Math.max(Math.floor(value), 1), MAX_LIMIT) : DEFAULT_LIMIT
}

export async function POST(request: Request) {
  const body = await parseJsonBody<ConversationSearchInput>(request)
  if (!body || typeof body.id !== 'string' || !SEARCH_ID.test(body.id) ||
      typeof body.keyword !== 'string' || !body.keyword.trim() || body.keyword.length > 256) {
    return jsonError(400, '搜索任务参数不合法')
  }
  // 不允许覆盖已有任务（包括其他窗口发来的任务）；身份只由这一次搜索持有。
  if (getBackgroundTask(body.id)) return jsonError(409, '搜索任务已存在')
  const keyword = body.keyword.trim()
  const limit = searchLimit(body.limit)
  const task = startBackgroundTask({
    id: body.id, kind: 'conversation-search', title: '搜索会话',
    // 登记响应丢失时也给遗留扫描一个兜底上限；正常取消不需要等这个期限。
    hardTimeoutMs: 30_000,
    run: async (signal, log) => {
      // 日志不记录搜索词或命中正文。
      log('开始扫描会话历史')
      try {
        const hits = await domain.searchConversations(keyword, limit, { signal })
        signal.throwIfAborted()
        log(`搜索完成，找到 ${hits.length} 条结果`)
        return { value: hits }
      } finally {
        if (signal.aborted) log('搜索已停止')
      }
    }
  })
  const result: ConversationSearchStarted = { taskId: task.id }
  return Response.json(result, { status: 202 })
}

export async function GET(request: Request) {
  const url = new URL(request.url)
  const taskId = url.searchParams.get('taskId')
  if (taskId !== null) {
    const task = SEARCH_ID.test(taskId) ? getBackgroundTask(taskId) : null
    if (!task || task.view().kind !== 'conversation-search') return jsonError(404, '搜索任务不存在')
    const outcome = await task.wait()
    if (outcome.detached) return jsonError(409, '搜索等待已结束')
    if (outcome.status === 'canceled') return Response.json([])
    if (outcome.status === 'failed') return fail(outcome.errorObject ?? new Error(outcome.error ?? '搜索失败'))
    return Response.json(outcome.value ?? [])
  }

  const keyword = url.searchParams.get('q') ?? ''
  if (!keyword.trim()) return jsonError(400, '请输入搜索关键词')
  const raw = url.searchParams.get('limit')
  // Number(null) === 0，缺省值必须先分开，否则默认只返回一条。
  const limit = searchLimit(raw === null ? undefined : Number(raw))
  try {
    return Response.json(await domain.searchConversations(keyword, limit))
  } catch (err) {
    return fail(err)
  }
}
