/**
 * `POST /api/speech/models/:id/download` → 启动下载，**立刻**回最新的 `SpeechModelsResult`。
 *
 * 不等下载完成：模型是 700MB 量级，等它下完再回包会让这条请求挂几分钟（还会被反向代理
 * 掐断）。下载本身登记成后台任务（`speech-model-download`），进度从
 * `GET /api/speech/status` 的 `download` 字段读，取消走 `/api/background-tasks/:id/cancel`。
 */
import { downloadModel } from '@/lib/server/speech/service'
import { speechErrorResponse } from '@/app/api/speech/_lib/errors'

export async function POST(
  _request: Request,
  context: { params: Promise<Record<string, string>> }
): Promise<Response> {
  const { id } = await context.params
  try {
    return Response.json(await downloadModel(decodeURIComponent(id ?? '')))
  } catch (error) {
    return speechErrorResponse(error)
  }
}
