/** `GET /api/tts/providers` → `TtsProvidersResult` */
import { listTtsProviders } from '@/lib/server/tts/providers'
import { ttsErrorResponse } from '@/app/api/tts/_lib/errors'

export async function GET(): Promise<Response> {
  try {
    return Response.json(await listTtsProviders())
  } catch (error) {
    return ttsErrorResponse(error)
  }
}
