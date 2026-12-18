/** 纯状态：文件 / diff 来源是数据，不是新的标签身份。 */
import type { GitChange, GitCommit } from '@fizz/git'
export type GitPreviewTarget =
  | { kind: 'local'; path: string; staged: boolean; deleted?: boolean; untracked?: boolean; openPath?: string }
  | { kind: 'compare'; path: string; from: string; to: string; deleted?: boolean }
  | { kind: 'conflict'; path: string }

export function gitPreviewKey(target: GitPreviewTarget): string {
  return JSON.stringify(target)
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
