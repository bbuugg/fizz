/** 防回归：工作台选择在文件消失时自动落到相邻文件，提交图跨页保留父节点 lane；折叠状态下点搜索要先展开分区。 */
import { describe, expect, it } from 'vitest'
import type { GitCommit } from '@fizz/workspace/git'
import { gitHistoryFrom, gitGraphRows, nextGitHistorySearchToggle, reconcileGitPreview } from './git-workbench-state'

describe('gitHistoryFrom', () => {
  it('未指定范围时使用当前分支，并随分支切换更新', () => {
    expect(gitHistoryFrom(null, 'main')).toBe('main')
    expect(gitHistoryFrom(null, 'feature/work')).toBe('feature/work')
  })
  it('尚未加载分支或处于分离头指针时回落 HEAD，而不是全部分支', () => {
    expect(gitHistoryFrom(null, undefined)).toBe('HEAD')
    expect(gitHistoryFrom(null, null)).toBe('HEAD')
  })
  it('保留显式选择的分支、HEAD 和全部分支范围', () => {
    expect(gitHistoryFrom('release', 'main')).toBe('release')
    expect(gitHistoryFrom('HEAD', 'main')).toBe('HEAD')
    expect(gitHistoryFrom('', 'main')).toBe('')
  })
})

describe('reconcileGitPreview', () => {
  const changes = [
    { path: 'a.ts', index: '.', worktree: 'M' },
    { path: 'b.ts', index: '?', worktree: '?' }
  ]
  it('当前文件不在对应分组时选中第一个候选并重算标志', () => {
    expect(reconcileGitPreview({ kind: 'local', path: 'gone.ts', staged: false, untracked: true, openPath: 'x' }, changes))
      .toEqual({ kind: 'local', path: 'a.ts', staged: false, deleted: false, untracked: false, openPath: undefined })
  })
  it('还有文件时保留选择，没有匹配项时清空', () => {
    const target = { kind: 'local' as const, path: 'a.ts', staged: false }
    expect(reconcileGitPreview(target, changes)).toBe(target)
    expect(reconcileGitPreview(target, [{ path: 'a.ts', index: 'M', worktree: '.' }])).toBeNull()
    expect(reconcileGitPreview({ kind: 'conflict', path: 'a.ts' }, changes)).toEqual({ kind: 'conflict', path: 'a.ts' })
  })
})

describe('nextGitHistorySearchToggle', () => {
  it('分区折叠时点搜索：展开分区并显示搜索栏', () => {
    expect(nextGitHistorySearchToggle(false, false)).toEqual({ open: true, searchOpen: true })
    // 搜索栏此前已展开但分区被折叠（点过标题收起）：再点搜索仍应展开分区让用户看到栏
    expect(nextGitHistorySearchToggle(false, true)).toEqual({ open: true, searchOpen: true })
  })
  it('搜索栏可见时点搜索：只收起搜索栏，分区保持展开', () => {
    expect(nextGitHistorySearchToggle(true, true)).toEqual({ open: true, searchOpen: false })
  })
  it('搜索栏未展开时点搜索：只显示搜索栏', () => {
    expect(nextGitHistorySearchToggle(true, false)).toEqual({ open: true, searchOpen: true })
  })
})

describe('gitGraphRows', () => {
  it('合并提交把多个父节点放进不同 lane，后续页继续已有父节点', () => {
    const commit = (hash: string, parents: string[]): GitCommit => ({
      hash, short: hash.slice(0, 4), subject: hash, author: 'a', date: '2026-01-01'
    , parents })
    const rows = gitGraphRows([
      commit('c', ['a', 'b']),
      commit('a', ['root']),
      commit('b', ['root'])
    ])
    expect(rows[0]).toMatchObject({ lane: 0, after: ['a', 'b'] })
    expect(rows[1]).toMatchObject({ lane: 0 })
    expect(rows[2]).toMatchObject({ lane: 1 })
    expect(rows[2].after).toEqual(['root'])
  })
  it('同一分支线颜色稳定，合并的另一侧父节点分配不同颜色', () => {
    const commit = (hash: string, parents: string[]): GitCommit => ({
      hash, short: hash.slice(0, 4), subject: hash, author: 'a', date: '2026-01-01'
    , parents })
    const rows = gitGraphRows([
      commit('c', ['a', 'b']),
      commit('a', ['root']),
      commit('b', ['root'])
    ])
    // c 的第一父节点 a 沿用 c 的颜色 0，合并另一侧 b 拿新颜色 1
    expect(rows[0].beforeColors).toEqual([0])
    expect(rows[0].afterColors).toEqual([0, 1])
    // a 线始终是 0；b 在下一行出现时仍是自己的 1
    expect(rows[1].beforeColors).toEqual([0, 1])
    expect(rows[1].afterColors).toEqual([0, 1])
    expect(rows[2].beforeColors).toEqual([0, 1])
    // b 合回 root（已在线上的 0 号颜色）后，只剩一条线
    expect(rows[2].afterColors).toEqual([0])
  })
})
