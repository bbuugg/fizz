/** `POST /api/tts/synthesize`（body: `TtsSynthesizeInput`）→ `TtsSynthesizeResult` */
import type { TtsSynthesizeInput } from '@fizz/plugin/tts'
import { parseJsonBody } from '@/app/api/_lib/auth'
import { synthesizeSpeech, TtsInvalidInputError } from '@/lib/server/tts/service'
import { ttsErrorResponse } from '@/app/api/tts/_lib/errors'

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await parseJsonBody<TtsSynthesizeInput>(request)
    if (!body) throw new TtsInvalidInputError('请求体不能为空')
    return Response.json(await synthesizeSpeech(body))
  } catch (error) {
    return ttsErrorResponse(error)
  }
}
