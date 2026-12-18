/**
 * 某个项目下的 worktree:
 * - POST:**新建**一个 git worktree(建目录 + 建分支)并登记成新项目 ——
 *   校验与落库在 `lib/server/projects.ts` 的 `createWorktree`;
 * - GET:列出新旧目录中的工作树。
 *
 * 这是给人在浏览器里开一个独立工作树的普通项目,与容器型项目(系统分配的目录)无关。
 */
import type { WorktreeInput } from '@fizz/contracts/agent-api'
import { createWorktree, projectError, scanProjectWorktrees } from '@/lib/server/projects'
import { domain } from '@/lib/server/state'
import { remoteUnsupported } from '@/lib/server/remote-guard'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const input = await parseJsonBody<WorktreeInput>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')

  try {
    return Response.json(await createWorktree(id, input))
  } catch (err) {
    const e = projectError(err)
    return jsonError(e.status, e.message)
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const denied = remoteUnsupported(workspace, 'worktree')
  if (denied) return denied

  return Response.json(await scanProjectWorktrees(workspace))
}
