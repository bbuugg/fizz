/** 纯状态：文件 / diff 来源是数据，不是新的标签身份。 */
import type { GitChange, GitCommit } from '@fizz/workspace/git'
export type GitPreviewTarget =
  | { kind: 'local'; path: string; staged: boolean; deleted?: boolean; untracked?: boolean; openPath?: string }
  | { kind: 'compare'; path: string; from: string; to: string; deleted?: boolean }
  | { kind: 'conflict'; path: string }

/** null 跟随当前分支；空串是显式的全部分支，不能当作缺省值。 */
export function gitHistoryFrom(selected: string | null, current: string | null | undefined): string {
  return selected ?? current ?? 'HEAD'
}

export function gitPreviewKey(target: GitPreviewTarget): string {
  return JSON.stringify(target)
}
/**
 * 「提交历史」标题栏搜索按钮的下一帧状态。
 *
 * 搜索栏挂在「分区展开」容器里（折叠时是 `hidden`），所以分区折叠时只把
 * `searchOpen` 置真没用 —— 栏还是看不见。这里按「搜索栏实际可见」判断这一下
 * 是收起还是展开：折叠状态下点搜索，先把分区展开再显示搜索栏。
 */
export function nextGitHistorySearchToggle(open: boolean, searchOpen: boolean): { open: boolean; searchOpen: boolean } {
  if (open && searchOpen) return { open, searchOpen: false }
  return { open: true, searchOpen: true }
}

export function reconcileGitPreview(target: GitPreviewTarget | null, changes: GitChange[]): GitPreviewTarget | null {
  if (!target || target.kind !== 'local') return target
  const candidates = changes.filter(change => target.staged ? change.index !== '.' && change.index !== '?' : change.worktree !== '.')
  if (candidates.some(change => change.path === target.path)) return target
  const next = candidates[0]
  return next ? { ...target, path: next.path, deleted: (target.staged ? next.index : next.worktree) === 'D', untracked: !target.staged && next.index === '?', openPath: undefined } : null
}
/**
 * 真实 parent 边；跨页父节点保留在 lane，后续页追加时不会丢线。
 * 每条线按分支继承颜色（`*Colors` 是调色板下标）：第一父节点沿用当前线，
 * 合并的另一侧父节点拿新颜色，同一分支整条线颜色不变，避免所有线同色分不清。
 */
export function gitGraphRows(commits: GitCommit[]) {
  let lanes: string[] = []
  const laneColors = new Map<string, number>()
  const colorOf = (hash: string): number => {
    let color = laneColors.get(hash)
    if (color === undefined) {
      // 取当前线上最小空闲色：并发 lane 不会撞色，死掉的分支颜色可复用
      const used = new Set(lanes.map(lane => laneColors.get(lane)))
      color = 0
      while (used.has(color)) color++
      laneColors.set(hash, color)
    }
    return color
  }
  return commits.map(commit => {
    if (!lanes.includes(commit.hash)) lanes.push(commit.hash)
    const before = [...lanes]
    const lane = lanes.indexOf(commit.hash)
    const laneColor = colorOf(commit.hash)
    const parents = commit.parents ?? []
    const inserted = parents.filter((parent, index) => {
      if (lanes.includes(parent)) return false
      if (index === 0) laneColors.set(parent, laneColor)
      else colorOf(parent)
      return true
    })
    lanes.splice(lane, 1, ...inserted)
    lanes = [...new Set(lanes)]
    const after = [...lanes]
    return { commit, lane, laneColor, before, beforeColors: before.map(colorOf), after, afterColors: after.map(colorOf) }
  })
}
