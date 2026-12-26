/**
 * `POST /api/speech/providers/:id/test` → `{ ok: true, message? }`。
 *
 * 设置页「测试连接」：调插件 provider 的 `test(host)`（如向厂商发一次最小请求验证凭据）。
 * 失败时把适配器抛出的错误原话回给前端（状态 400），让用户能照着改配置。
 */
import { jsonError } from '@/lib/server/lib/http'
import {
  SpeechProviderNotConfiguredError,
  SpeechProviderNotFoundError,
  SpeechUnsupportedError,
  testSpeechProvider
} from '@/lib/server/speech/service'
import { speechErrorResponse } from '@/app/api/speech/_lib/errors'

export async function POST(
  _request: Request,
  context: { params: Promise<Record<string, string>> }
): Promise<Response> {
  const { id } = await context.params
  try {
    return Response.json(await testSpeechProvider(decodeURIComponent(id ?? '')))
  } catch (error) {
    if (
      error instanceof SpeechProviderNotFoundError ||
      error instanceof SpeechProviderNotConfiguredError ||
      error instanceof SpeechUnsupportedError
    ) {
      return speechErrorResponse(error)
    }
    return jsonError(400, error instanceof Error ? error.message : String(error))
  }
}
