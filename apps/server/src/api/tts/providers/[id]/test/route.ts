/** `POST /api/tts/providers/:id/test` → `{ ok: true, message? }` */
import { jsonError } from '@/lib/server/lib/http'
import { testTtsProvider } from '@/lib/server/tts/service'
import { ttsErrorResponse } from '@/app/api/tts/_lib/errors'

export async function POST(
  _request: Request,
  context: { params: Promise<Record<string, string>> }
): Promise<Response> {
  const { id } = await context.params
  try {
    return Response.json(await testTtsProvider(decodeURIComponent(id ?? '')))
  } catch (error) {
    if (error instanceof Error && error.name.startsWith('Tts')) {
      return ttsErrorResponse(error)
    }
    return jsonError(400, error instanceof Error ? error.message : String(error))
  }
}
