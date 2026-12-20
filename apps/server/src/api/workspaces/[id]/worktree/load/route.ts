/**
 * 登记扫描到的已有工作树。
 * POST /api/workspaces/:id/worktree/load（body: `WorktreeLoadInput`）
 *
 * 与同级的 POST /api/workspaces/:id/worktree 的区别：那个是「新建」（建目录 + 建分支），
 * 这个只是「加载」—— worktree 已经在磁盘上了（手工 `git worktree add` 出来的、
 * 或从别处拷过来的目录），把它补进工作区列表、挂到当前项目下面。
 *
 * 只允许选择服务端重新扫描得到的目录。
 */
import { scanProjectWorktrees } from '@/lib/server/projects'
import type { WorktreeLoadInput } from '@fizz/contracts/agent-api'
import { WORKTREE_IDENTIFIER_RE } from '@fizz/contracts/agent-api'
import { domain } from '@/lib/server/state'
import { remoteUnsupported } from '@/lib/server/remote-guard'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const denied = remoteUnsupported(workspace, 'worktree')
  if (denied) return denied

  const input = await parseJsonBody<WorktreeLoadInput>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')

  const identifier = input.identifier?.trim() ?? ''
  if (!WORKTREE_IDENTIFIER_RE.test(identifier)) {
    return jsonError(400, 'worktree 标识只能包含字母、数字、-、_、.，且要以字母或数字开头')
  }

  const matches = (await scanProjectWorktrees(workspace)).filter(entry => entry.isWorktree &&
    entry.identifier === identifier && (input.path === undefined || input.path === entry.path))
  if (!matches.length) return jsonError(404, '未找到对应工作树，请刷新后重试')
  if (matches.length > 1) return jsonError(409, '存在同名工作树，请指定目录')
  const worktreePath = matches[0]!.path

  try {
    // addWorkspace 按路径去重：目录已经在列表里时不会建重复项（等于一次幂等加载）
    const created = await domain.addWorkspace({
      path: worktreePath,
      name: input.name?.trim() || identifier,
      isWorktree: true,
      parentWorkspaceId: workspace.id
    })
    return Response.json(created)
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
