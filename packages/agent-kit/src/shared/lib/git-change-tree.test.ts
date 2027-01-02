/** 防回归：变更列表摊平后顺序与树状递归一致，折叠目录的子节点不出现；平铺不带目录行。 */
import { describe, expect, it } from 'vitest'
import type { GitChange } from '@fizz/workspace/git'
import { changeListRows } from './git-change-tree'

function change(path: string): GitChange {
  return {
    path,
    index: '.',
    worktree: 'M',
    origPath: undefined
  } as unknown as GitChange
}

const changes = [
  change('src/b.ts'),
  change('src/a.ts'),
  change('docs/readme.md'),
  change('root.ts')
]

describe('changeListRows', () => {
  it('树状视图按目录在前、文件按名称排序展开，目录行带 key', () => {
    const rows = changeListRows(changes, true, new Set())
    expect(rows.map((row) => (row.kind === 'dir' ? `D:${row.dir.path}` : `F:${row.change.path}@${row.depth}`))).toEqual([
      'D:docs',
      'F:docs/readme.md@1',
      'D:src',
      'F:src/a.ts@1',
      'F:src/b.ts@1',
      'F:root.ts@0'
    ])
    expect(rows.every((row) => row.key && !row.key.includes('undefined'))).toBe(true)
  })

  it('折叠目录只保留目录行，子节点不再摊出来', () => {
    const rows = changeListRows(changes, true, new Set(['src']))
    expect(rows.map((row) => (row.kind === 'dir' ? `D:${row.dir.path}` : `F:${row.change.path}`))).toEqual([
      'D:docs',
      'F:docs/readme.md',
      'D:src',
      'F:root.ts'
    ])
  })

  it('平铺视图直接按原始顺序列文件、depth 恒为 0', () => {
    const rows = changeListRows(changes, false, new Set(['src']))
    expect(rows.map((row) => (row.kind === 'dir' ? 'D' : `${row.change.path}@${row.depth}`))).toEqual([
      'src/b.ts@0',
      'src/a.ts@0',
      'docs/readme.md@0',
      'root.ts@0'
    ])
  })
})
