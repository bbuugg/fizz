/**
 * `GET /api/speech/models` → `SpeechModelsResult`（可下载的语音模型清单）。
 *
 * 与 `status.models` 同一份形状；独立一条是为了「只刷新清单」时不必问模型加载状态。
 */
import { speechModels } from '@/lib/server/speech/service'
import { speechErrorResponse } from '@/app/api/speech/_lib/errors'

export async function GET(): Promise<Response> {
  try {
    return Response.json(await speechModels())
  } catch (error) {
    return speechErrorResponse(error)
  }
}
