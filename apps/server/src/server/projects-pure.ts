/**
 * 项目服务的纯函数部分:不 import 任何单例 / IO 模块,
 * `lib/server/projects.ts` 与 `scripts/verify-projects.mts` 共用 ——
 * 判定逻辑只写一遍,验证才有意义。
 */
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

const WIN32_RESERVED = new Set([
  'con', 'prn', 'aux', 'nul',
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`)
])

/** 目录名不合法时返回人话原因;合法返回 null(自 fs/dirs 路由迁出,前后端同一套规则) */
export function invalidNameReason(name: string): string | null {
  if (!name) return '文件夹名不能为空'
  if (/[/\\:\0]/.test(name)) return '文件夹名里不能有 / \\ : 这些字符'
  if (name === '.' || name === '..') return '文件夹名不能是 . 或 ..'
  if (process.platform === 'win32') {
    if (WIN32_RESERVED.has(name.toLowerCase())) return `${name} 是 Windows 保留名,换一个`
    if (/[. ]$/.test(name)) return 'Windows 下文件夹名不能用点或空格结尾'
  }
  return null
}

export function defaultWorktreeRoot(dataDir: string): string {
  return resolve(dataDir, 'worktrees')
}

/** 默认项目根目录（`fizz.agent.projectsRoot` 留空时使用） */
export function defaultProjectsRoot(dataDir: string): string {
  return resolve(dataDir, 'projects')
}

export function validWorktreeRoot(path: unknown): path is string {
  return typeof path === 'string' && !/[\x00-\x1f]/.test(path) &&
    (!path.trim() || isAbsolute(path.trim()))
}

/** 项目 id 在重命名后不变，同名仓库不会冲突。 */
export function projectWorktreeDir(dataDir: string, configured: string, id: string): string {
  if (!validWorktreeRoot(configured) || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('无效的 worktree 目录或项目标识')
  return join(configured.trim() || defaultWorktreeRoot(dataDir), id)
}

/** 只认源仓库登记的工作树，根目录变更后仍能通过项目 id 找回历史位置。 */
export function matchesProjectTree(path: string, parent: { id: string; path: string }): boolean {
  return basename(dirname(path)) === parent.id || worktreeIdentifierOf(path, parent.path) !== null
}

/** 旧版项目内目录 */
export const WORKTREE_DIR = '.worktree'

/**
 * 从 `<父目录>/.worktree/<标识>` 里取出标识;不符合这个形状返回 null。
 * 删除磁盘目录前的路径形状闸(三道闸之一),纯路径判定。
 */
export function worktreeIdentifierOf(worktreePath: string, parentPath: string): string | null {
  const prefix = `${resolve(parentPath, WORKTREE_DIR)}${sep}`
  const resolved = resolve(worktreePath)
  if (!resolved.startsWith(prefix)) return null
  const name = resolved.slice(prefix.length)
  return name && !name.includes(sep) ? name : null
}
