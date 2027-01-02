/** 内置 OAuth 厂商及登录状态：GET /api/models/oauth/providers */
import { domain } from '@/lib/server/state'

export async function GET(): Promise<Response> {
  return Response.json(domain.listModelOAuthProviders())
}
