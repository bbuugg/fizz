import { posix, win32 } from 'node:path'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { GitDirectoryMapping } from '@fizz/workspace/workspace-config'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import { gitDirectoryMappingsOf } from '../server/services/workspace-config'
import { gitExecFor, repoBackendFor, workspaceRepoRoot } from './workspace-repo'

type Workspace = Pick<AgentWorkspace, 'path' | 'remote'> & { id?: string }

function validName(name: string): boolean {
  return !!name && !['.', '..', '.git', '.fizz'].includes(name) && !/[\\/\0]/.test(name)
}

function pathFlavor(workspace: Workspace): typeof posix | typeof win32 {
  return workspace.remote || process.platform !== 'win32' ? posix : win32
}

/** 工作区目录映射现读盘：老数据 / 没配过都是空清单 */
async function mappingsOf(workspace: Workspace): Promise<GitDirectoryMapping[]> {
  if (!workspace.id || !workspace.path) return []
  return gitDirectoryMappingsOf(workspace.path)
}

async function childRoot(workspace: Workspace, backend: WorkspaceBackend, name: string) {
  const path = backend.join(workspace.path, name)
  if (!await backend.stat(backend.join(path, '.git'))) return null
  // rev-parse 会向上查找。子仓库删除后不能把操作重定向到父仓库。
  const root = await workspaceRepoRoot({ path }, gitExecFor(workspace))
  const paths = pathFlavor(workspace)
  return root && paths.relative(path, root) === '' ? root : null
}

/**
 * 校验一条目录映射确实指向工作区内的某个 git 仓库根。
 *
 * 与自动扫描一样要求 `rev-parse --show-toplevel` 恰好等于目标目录，避免映射到普通
 * 子目录后 git 向上命中父仓库；相对路径由 `normalizeGitDirectoryMapping` 规整过，
 * 这里再用 `paths.relative` 兜住越界（符号链接 / 手改文件）。
 */
async function mappingRoot(
  workspace: Workspace,
  backend: WorkspaceBackend,
  path: string
): Promise<string | null> {
  const paths = pathFlavor(workspace)
  const target = backend.join(workspace.path, path)
  const rel = paths.relative(workspace.path, target)
  if (rel.startsWith('..') || paths.isAbsolute(rel)) return null
  const entry = await backend.stat(target)
  if (entry?.type !== 'dir') return null
  const root = await workspaceRepoRoot({ path: target }, gitExecFor(workspace))
  return root && paths.relative(target, root) === '' ? target : null
}

export async function repositories(workspace: Workspace): Promise<string[]> {
  if (!workspace.path) return []
  const backend = repoBackendFor(workspace, workspace.path)
  const entries = await backend.readDir(workspace.path, { withSize: false })
  const names = entries.filter(e => e.type === 'dir' && validName(e.name)).map(e => e.name)
  const result: string[] = []
  // 限制并发，特别是 SSH 工作区。只对含 .git 目录或文件的候选调用 Git。
  let cursor = 0
  async function scan() {
    while (cursor < names.length) {
      const name = names[cursor++]
      if (await childRoot(workspace, backend, name).catch(() => null)) result.push(name)
    }
  }
  await Promise.all([scan(), scan(), scan(), scan()])
  if (await workspaceRepoRoot(workspace, gitExecFor(workspace))) result.unshift('.')

  // 显式目录映射：只把能解析成真实仓库根的显示名加进选择器，与自动扫描去重
  for (const mapping of await mappingsOf(workspace)) {
    if (result.includes(mapping.name)) continue
    if (await mappingRoot(workspace, backend, mapping.path).catch(() => null)) result.push(mapping.name)
  }
  return result.sort((a, b) => (a === '.' ? -1 : b === '.' ? 1 : a.localeCompare(b)))
}

/**
 * 每个请求单独解析仓库。自动扫描只接受工作区下真实存在的一级目录，不接受链接或绝对路径；
 * 用户显式配置的目录映射可以指向工作区内任意深度，但同样过「真实仓库根」校验。
 */
export async function selectedRoot(workspace: Workspace, request: Request): Promise<string | null> {
  const name = new URL(request.url).searchParams.get('repo')
  if (name === null) return workspaceRepoRoot(workspace, gitExecFor(workspace))
  if (!workspace.path) return null
  for (const mapping of await mappingsOf(workspace)) {
    if (mapping.name !== name) continue
    const backend = repoBackendFor(workspace, workspace.path)
    return mappingRoot(workspace, backend, mapping.path).catch(() => null)
  }
  if (!validName(name)) return null
  const backend = repoBackendFor(workspace, workspace.path)
  const entries = await backend.readDir(workspace.path, { withSize: false })
  if (!entries.some(e => e.type === 'dir' && e.name === name)) return null
  return childRoot(workspace, backend, name)
}
