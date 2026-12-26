/** 日志按 JSONL 记录边界分页；下载同样复用分页读取，不把所有历史载入服务端内存。 */
import { deleteTriggerRun, getTriggerRunLogs, TriggerRunError } from '@fizz/workspace'
import { triggerRunResponseError, triggerRunWorkspace } from '@/lib/server/trigger-runs'

type Ctx = { params: Promise<{ id: string; runId: string }> }
export async function GET(request: Request, { params }: Ctx) {
  try {
    const { id, runId } = await params
    const path = triggerRunWorkspace(id)
    const query = new URL(request.url).searchParams
    const offset = Number(query.get('offset') ?? 0)
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TriggerRunError(400, '日志偏移非法')
    const downloading = query.has('download')
    const first = await getTriggerRunLogs(path, runId, downloading ? 0 : offset)
    if (!downloading) return Response.json(first, { headers: { 'Cache-Control': 'no-store' } })
    if (first.run.status === 'running') throw new TriggerRunError(409, '请等待运行结束后下载日志')
    // 下载是点击时的快照，不跟随永不结束的命令；JSONL 第一行带执行快照与终态信息。
    const encoder = new TextEncoder()
    let page = first
    const initial = JSON.stringify({ run: first.run }) + '\n'
    let header = true
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          if (header) { controller.enqueue(encoder.encode(initial)); header = false; return }
          controller.enqueue(encoder.encode(page.logs.map(log => JSON.stringify(log) + '\n').join('')))
          if (!page.hasMore) { controller.close(); return }
          page = await getTriggerRunLogs(path, runId, page.nextOffset)
        } catch (err) { controller.error(err) }
      }
    })
    return new Response(body, { headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Content-Disposition': `attachment; filename="trigger-run-${runId}.jsonl"`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'
    } })
  } catch (err) { return triggerRunResponseError(err) }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { id, runId } = await params
    await deleteTriggerRun(triggerRunWorkspace(id), runId)
    return Response.json({ ok: true })
  } catch (err) { return triggerRunResponseError(err) }
}
