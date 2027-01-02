import { posix, win32 } from 'node:path'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import { gitExecFor, repoBackendFor, workspaceRepoRoot } from './workspace-repo'

type Workspace = Pick<AgentWorkspace, 'path' | 'remote'>

function validName(name: string): boolean {
  return !!name && !['.', '..', '.git', '.fizz'].includes(name) && !/[\\/\0]/.test(name)
}

async function childRoot(workspace: Workspace, backend: WorkspaceBackend, name: string) {
  const path = backend.join(workspace.path, name)
  if (!await backend.stat(backend.join(path, '.git'))) return null
  // rev-parse 会向上查找。子仓库删除后不能把操作重定向到父仓库。
  const root = await workspaceRepoRoot({ path }, gitExecFor(workspace))
  const paths = workspace.remote || process.platform !== 'win32' ? posix : win32
  return root && paths.relative(path, root) === '' ? root : null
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
  result.sort((a, b) => a.localeCompare(b))
  if (await workspaceRepoRoot(workspace, gitExecFor(workspace))) result.unshift('.')
  return result
}

/** 每个请求单独解析仓库。只接受工作区下真实存在的一级目录，不接受链接或绝对路径。 */
export async function selectedRoot(workspace: Workspace, request: Request): Promise<string | null> {
  const name = new URL(request.url).searchParams.get('repo')
  if (name === null) return workspaceRepoRoot(workspace, gitExecFor(workspace))
  if (!workspace.path || !validName(name)) return null
  const backend = repoBackendFor(workspace, workspace.path)
  const entries = await backend.readDir(workspace.path, { withSize: false })
  if (!entries.some(e => e.type === 'dir' && e.name === name)) return null
  return childRoot(workspace, backend, name)
}
