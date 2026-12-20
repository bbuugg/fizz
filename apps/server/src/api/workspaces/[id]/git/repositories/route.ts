import { domain } from '@/lib/server/state'
import { repositories } from '@/lib/git-repositories'
import { jsonError } from '@/app/api/_lib/auth'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  return Response.json(await repositories(workspace))
}
