/**
 * `DELETE /api/speech/models/:id` → 删掉本地模型文件，回最新的 `SpeechModelsResult`。
 *
 * 删掉的正好是当前选中项时，服务层会自动改选一个还装着的模型（都没有就清空选择），
 * 所以这里不需要客户端再发一次「选模型」。
 */
import { removeModel } from '@/lib/server/speech/service'
import { speechErrorResponse } from '@/app/api/speech/_lib/errors'

export async function DELETE(
  _request: Request,
  context: { params: Promise<Record<string, string>> }
): Promise<Response> {
  const { id } = await context.params
  try {
    return Response.json(await removeModel(decodeURIComponent(id ?? '')))
  } catch (error) {
    return speechErrorResponse(error)
  }
}
