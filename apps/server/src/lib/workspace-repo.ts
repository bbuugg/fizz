import { localGitExec, repoRoot, type GitExec } from '@fizz/workspace/git'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import { createLocalBackend } from '@fizz/tools'
import { createRemoteBackend } from '@/lib/server/ssh/workspace-backend'
import { createRemoteGitExec } from '@/lib/server/ssh/git-exec'

/**
 * 这个工作区**自己的**仓库根；不是仓库（或这台机器没装 git）返回 `null`。
 *
 * 直接交给 `repoRoot(workspace.path)`：工作区清单里的都是用户主动登记的目录，
 * 子目录视角是他自己选的，保留。
 */
export async function workspaceRepoRoot(
  workspace: Pick<AgentWorkspace, 'path'>,
  exec: GitExec = localGitExec
): Promise<string | null> {
  return repoRoot(workspace.path, exec)
}

/**
 * 这个工作区的 git 执行器：远端工作区把命令发到那台 SSH 主机上跑，其余仍走本机
 * （simple-git）。路由层拿到它之后，所有 `git(cwd, args, exec)` 本地 / 远端同一套代码。
 */
export function gitExecFor(workspace: Pick<AgentWorkspace, 'remote'>): GitExec {
  return workspace.remote ? createRemoteGitExec(workspace.remote.hostId) : localGitExec
}

/**
 * 以**仓库根**为边界的文件操作（diff 读未跟踪文件、回滚删未跟踪文件、目录回滚 stat）。
 * 远端走 SFTP，本机走 fs —— 语义与 Agent 工具用的 `WorkspaceBackend` 完全一致。
 */
export function repoBackendFor(
  workspace: Pick<AgentWorkspace, 'remote'>,
  root: string
): WorkspaceBackend {
  return workspace.remote
    ? createRemoteBackend(workspace.remote.hostId, root)
    : createLocalBackend(root)
}

/** 「不是仓库」的提示文案：远端工作区要把「没装 git / 连不上」一并说清，别指向本机 */
export function notRepoMessage(workspace: Pick<AgentWorkspace, 'remote'>): string {
  return workspace.remote
    ? '这个工作区不是 git 仓库（远端主机上也可能没装 git，或当前连不上）'
    : '这个工作区不是 git 仓库（也可能这台机器上没装 git）'
}
