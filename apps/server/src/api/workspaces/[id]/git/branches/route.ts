/**
 * 源代码管理（git）：本地 / 远端分支与标签清单。
 * GET /api/workspaces/:id/git/branches[?prune=1]
 *
 * `prune=1` 时顺带`git fetch --prune --all`，把远端已删的分支从列表里抹掉。
 * **默认不修剪**：这个接口在面板每次可见 / 每次写操作后都会调，远端 fetch 要走网络，
 * 无脑带上会让「点一下就等一下」。修剪只挂在用户手动点刷新时（见 GitPanel 的刷新按钮）。
 */
import { domain } from '@/lib/server/state'
import { gitExecFor, notRepoMessage } from '@/lib/workspace-repo'
import { selectedRoot } from '@/lib/git-repositories'
import { jsonError } from '@/app/api/_lib/auth'
import { git, parseBranchRefs, parseTagRefs, pruneRemoteRefs, type GitBranchesResult } from '@fizz/workspace/git'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const exec = gitExecFor(workspace)
  const root = await selectedRoot(workspace, request)
  if (!root) return jsonError(400, notRepoMessage(workspace))

  // 只在手动刷新时修剪远端跟踪分支：远端已删的分支不该继续挂在列表里
  // （留着的话用户点删除只会撞上 git 的 "remote ref does not exist"）。
  // 离线 / 没凭据 / 超时都直接跳过，用上一次 fetch 的结果，不影响列表可用性。
  if (new URL(request.url).searchParams.get('prune') === '1') {
    await pruneRemoteRefs(root, 15_000, exec)
  }

  const [local, remote, current, head, tagRefs] = await Promise.all([
    git(root, [
      'for-each-ref', 'refs/heads',
      '--format=%(refname:short)%00%(upstream:short)%00%(upstream:track)'
    ], exec),
    git(root, ['for-each-ref', 'refs/remotes', '--format=%(refname:short)'], exec),
    git(root, ['branch', '--show-current'], exec),
    git(root, ['rev-parse', '--verify', 'HEAD'], exec),
    git(root, [
      'for-each-ref', 'refs/tags',
      '--format=%(refname:short)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)'
    ], exec)
  ])
  const lines = (text: string): string[] =>
    text.split('\n').map((s) => s.trim()).filter(Boolean)
  const localRefs = parseBranchRefs(local.stdout)
  const result: GitBranchesResult = {
    current: current.stdout.trim() || null,
    head: head.ok ? head.stdout.trim() || null : null,
    branches: localRefs.branches,
    tracking: localRefs.tracking,
    /*
     * ⚠️ 过滤掉 `refs/remotes/<remote>/HEAD`。
     *
     * 它是符号引用（指向该远端的默认分支），**不是一条可检出的分支**。注意它的
     * `%(refname:short)` 是 **`origin`**（没有 `/HEAD` 后缀）—— 所以按 `endsWith('/HEAD')`
     * 判永远判不到，列表里会多出一条叫 `origin` 的假分支，点它等于检出 `origin/HEAD`
     * （还会进分离头指针）。远端跟踪分支的短名一定带 `<remote>/`，按「有没有 `/`」判最稳。
     */
    remotes: lines(remote.stdout).filter((r) => r.includes('/') && !r.endsWith('/HEAD')),
    tags: tagRefs.ok ? parseTagRefs(tagRefs.stdout) : []
  }
  return Response.json(result)
}
