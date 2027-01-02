/** Git 行内「打开文件」的路径判据：在「仓库相对」与「工作区相对」之间互转。 */
import type { GitChange } from '@fizz/workspace/git'
import { workspaceRelativePath } from '@fizz/agent-kit/shared/lib/workspace-path'

/** 仓库相对路径转文件面板使用的工作区相对路径。 */
export function repoPathOpenPath(
  path: string,
  workspaceRoot: string,
  repoRoot: string | null | undefined
): string | null {
  if (!workspaceRoot || !repoRoot || !path) return null
  return workspaceRelativePath(`${repoRoot}/${path}`, workspaceRoot)
}

export function gitChangeOpenPath(
  change: GitChange,
  letter: string,
  workspaceRoot: string,
  repoRoot: string | null | undefined
): string | null {
  if (letter === 'D' || change.worktree === 'D') return null
  return repoPathOpenPath(change.path, workspaceRoot, repoRoot)
}
