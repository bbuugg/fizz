/** Git 工作台的按需只读数据。写操作仍只有 action + 后台任务一条路径。 */
import { readGitWorkbench, type GitWorkbenchQuery } from '@fizz/workspace/git'
import { domain } from '@/lib/server/state'
import { gitExecFor, notRepoMessage, repoBackendFor } from '@/lib/workspace-repo'
import { selectedRoot } from '@/lib/git-repositories'
import { jsonError } from '@/app/api/_lib/auth'
import { fail } from '@/app/api/_lib/http'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const root = await selectedRoot(workspace, request)
  if (!root) return jsonError(400, notRepoMessage(workspace))
  const query = Object.fromEntries(new URL(request.url).searchParams)
  if (!['log', 'compare', 'diff', 'state', 'conflict', 'reflog', 'image'].includes(query.view)) return jsonError(400, '未知 Git 查询')
  try {
    return Response.json(await readGitWorkbench(root, {
      ...query, view: query.view as GitWorkbenchQuery['view'], skip: Number(query.skip || 0),
      staged: query.staged === 'true', ignoreWhitespace: query.ignoreWhitespace === 'true'
    }, gitExecFor(workspace), repoBackendFor(workspace, root)))
  } catch (error) { return fail(error) }
}
