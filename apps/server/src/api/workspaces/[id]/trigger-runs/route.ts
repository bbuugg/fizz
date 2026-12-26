/** 元数据列表不带输出；50 条游标分页，可按规则筛选，也可查看已删规则的历史。 */
import { listTriggerRuns, TriggerRunError } from '@fizz/workspace'
import { triggerRunResponseError, triggerRunWorkspace } from '@/lib/server/trigger-runs'

type Ctx = { params: Promise<{ id: string }> }
export async function GET(request: Request, { params }: Ctx) {
  try {
    const { id } = await params
    const query = new URL(request.url).searchParams
    const cursor = query.get('cursor') ?? undefined
    if (cursor && !/^\d{16}:[a-zA-Z0-9_-]{1,100}$/.test(cursor)) throw new TriggerRunError(400, '历史分页游标非法')
    return Response.json(await listTriggerRuns(triggerRunWorkspace(id), query.get('triggerId') ?? undefined, cursor), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) { return triggerRunResponseError(err) }
}
