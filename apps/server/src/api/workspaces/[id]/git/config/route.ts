/**
 * 源代码管理（git）：读取 / 保存面板里的 Git 设置（用户身份、默认分支、拉取推送、换行符等）。
 * GET  /api/workspaces/:id/git/config
 * POST /api/workspaces/:id/git/config  body: GitConfigSaveInput
 *
 * 配置键只认 `@fizz/workspace/git` 的白名单（见 config.ts），原始配置里的远端凭据等不会下发给前端。
 * 写操作与 `git action` 共用同一把仓库写锁（同一 common-dir 含 worktree 一起串行）。
 */
import {
  applyGitConfigUpdates,
  canonicalGitConfigKey,
  readGitConfig,
  validateGitConfigUpdate,
  type GitConfigSaveInput,
  type GitConfigScope,
  type GitConfigUpdate
} from '@fizz/workspace/git'
import { domain } from '@/lib/server/state'
import { gitExecFor, notRepoMessage } from '@/lib/workspace-repo'
import { selectedRoot } from '@/lib/git-repositories'
import { serializeGitWrite } from '@/lib/git-write-queue'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const root = await selectedRoot(workspace, request)
  if (!root) return jsonError(400, notRepoMessage(workspace))
  try {
    return Response.json(await readGitConfig(root, gitExecFor(workspace)))
  } catch (error) {
    return jsonError(400, error instanceof Error ? error.message : '读取 Git 配置失败')
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const workspace = domain.getWorkspace(id)
  if (!workspace) return jsonError(404, '工作区不存在')
  const root = await selectedRoot(workspace, request)
  if (!root) return jsonError(400, notRepoMessage(workspace))
  const body = await parseJsonBody<GitConfigSaveInput>(request)
  if (!body || !Array.isArray(body.updates) || body.updates.length === 0) {
    return jsonError(400, '没有要保存的配置')
  }
  if (body.updates.length > 50) return jsonError(400, '一次最多保存 50 项配置')

  const updates: GitConfigUpdate[] = []
  for (const raw of body.updates) {
    const item = (raw ?? {}) as {
      scope?: unknown
      key?: unknown
      value?: unknown
    }
    const key = item.key as string
    const scope = item.scope as GitConfigScope
    // 文本项留空 = 删除该作用域的显式值（沿用全局 / 系统默认）；枚举项空值也按未设置处理
    const trimmed = typeof item.value === 'string' ? item.value.trim() : item.value
    const value = trimmed === '' ? null : trimmed
    const invalid = validateGitConfigUpdate({ scope, key, value })
    if (invalid) return jsonError(400, invalid)
    const canonicalKey = canonicalGitConfigKey(key)
    if (!canonicalKey) return jsonError(400, `不支持的 Git 配置项：${key}`)
    updates.push({ scope, key: canonicalKey, value: value as string | null })
  }

  const exec = gitExecFor(workspace)
  const common = await exec(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const queueKey = `${workspace.remote?.hostId ?? 'local'}:${common.ok ? common.stdout.trim() : root}`
  try {
    await serializeGitWrite(queueKey, new AbortController().signal, () =>
      applyGitConfigUpdates(root, updates, exec)
    )
    return Response.json(await readGitConfig(root, exec))
  } catch (error) {
    return jsonError(400, error instanceof Error ? error.message : '保存 Git 配置失败')
  }
}
