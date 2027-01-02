/** Git 工作台只读查询与显式写动作；浏览器只做 type import。 */
import type { GitCommit, GitCommitFileStat } from './types'

export type GitOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert'
export interface GitWorkbenchQuery {
  view: 'log' | 'compare' | 'diff' | 'state' | 'conflict' | 'reflog' | 'image'
  from?: string
  to?: string
  path?: string
  staged?: boolean
  ignoreWhitespace?: boolean
  skip?: number
  search?: string
  author?: string
  since?: string
}
export interface GitOperationState {
  operation: GitOperation | null
  conflicts: string[]
}
export interface GitConflictContent {
  path: string
  base: string
  ours: string
  theirs: string
  result: string
  fingerprint: string
  binary: boolean
  oursDeleted: boolean
  theirsDeleted: boolean
}
export interface GitReflogEntry { hash: string; selector: string; subject: string }
export interface GitWorkbenchResult {
  imageDiff?: GitImageDiff
  commits?: GitCommit[]
  files?: GitCommitFileStat[]
  diff?: string
  fingerprint?: string
  truncated?: boolean
  hasMore?: boolean
  state?: GitOperationState
  conflict?: GitConflictContent
  reflog?: GitReflogEntry[]
}
/** 图片只读比较：每侧独立报告缺失 / 限额 / 失败，不把失败伪装成新增或删除。 */
export interface GitImageSide {
  path: string
  revision: string
  state: 'ready' | 'missing' | 'too-large' | 'unsupported' | 'error'
  size?: number
  mime?: string
  dataUrl?: string
  error?: string
}
export interface GitImageDiff {
  before: GitImageSide
  after: GitImageSide
}
export type GitWorkbenchAction =
  | { action: 'fetch'; remote?: string; branch?: string }
  | { action: 'amend'; message: string }
  | { action: 'merge' | 'rebase' | 'cherry-pick' | 'revert'; ref: string; mainline?: number }
  | { action: 'operation'; operation: GitOperation; command: 'continue' | 'abort' }
  | { action: 'apply-hunk'; path: string; staged: boolean; hunk: number; fingerprint: string }
  | { action: 'resolve-conflict'; path: string; content: string; fingerprint: string; delete?: boolean }
export type GitTaskActionInput = import('./types').GitActionInput & { taskId?: string }
