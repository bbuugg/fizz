import { posix, win32 } from 'node:path'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { GitDirectoryMapping } from '@fizz/workspace/workspace-config'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import { git } from '@fizz/workspace/git'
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

/**
 * 只读解析工作区根 `.gitmodules` 里的 submodule 路径（不写 workspace.json）。
 *
 * 用 `git config --file` 而不是自己写 INI 解析：本地 / 远端 SSH 经 `gitExecFor`
 * 走同一套语义（引号、转义、注释都交给 git）。工作区不是仓库根或没有 `.gitmodules` 时返回空。
 */
async function submodulePaths(workspace: Workspace): Promise<string[]> {
  if (!workspace.path) return []
  const exec = gitExecFor(workspace)
  if (!await workspaceRepoRoot(workspace, exec).catch(() => null)) return []
  const run = await git(
    workspace.path,
    ['config', '--file', '.gitmodules', '--get-regexp', '^submodule\\..*\\.path$'],
    exec
  ).catch(() => null)
  if (!run?.ok) return []
  const paths: string[] = []
  for (const line of run.stdout.split(/\r?\n/)) {
    const match = /^\S+\s+(.+?)\s*$/.exec(line)
    const raw = match?.[1]?.trim().replace(/\\/g, '/')
    if (!raw || raw.startsWith('/') || raw.includes('\0')) continue
    const segments = raw.split('/')
    if (segments.some(s => !s || s === '.' || s === '..')) continue
    paths.push(segments.join('/'))
  }
  return [...new Set(paths)]
}

/**
 * 由 `.gitmodules` 派生的只读映射：取路径末段作显示名，逐一过「真实仓库根」校验。
 * 未初始化的 submodule（目录不存在 / 没有 `.git` 文件）会被静默跳过；同名末段只保留一个。
 */
async function submoduleEntries(
  workspace: Workspace,
  backend: WorkspaceBackend
): Promise<GitDirectoryMapping[]> {
  const paths = await submodulePaths(workspace)
  if (paths.length === 0) return []
  const pathsFlavor = pathFlavor(workspace)
  const seen = new Set<string>()
  const candidates: GitDirectoryMapping[] = []
  for (const path of paths.sort()) {
    const name = pathsFlavor.basename(path)
    if (!validName(name) || seen.has(name)) continue
    seen.add(name)
    candidates.push({ name, path })
  }
  const valid: GitDirectoryMapping[] = []
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(4, candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const item = candidates[cursor++]
      if (await mappingRoot(workspace, backend, item.path).catch(() => null)) valid.push(item)
    }
  }))
  return valid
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
  // `.gitmodules` 派生：submodule 自动出现在选择器里，但不写回 workspace.json
  for (const item of await submoduleEntries(workspace, backend)) {
    if (result.includes(item.name)) continue
    result.push(item.name)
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
  for (const item of await submoduleEntries(workspace, backend)) {
    if (item.name !== name) continue
    return mappingRoot(workspace, backend, item.path).catch(() => null)
  }
  const entries = await backend.readDir(workspace.path, { withSize: false })
  if (!entries.some(e => e.type === 'dir' && e.name === name)) return null
  return childRoot(workspace, backend, name)
}
