/** 防止新工作树落回源项目、同名项目冲突，或更换根目录后无法管理旧工作树。 */
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchesProjectTree, projectWorktreeDir, validWorktreeRoot } from './projects-pure'

describe('项目工作树路径', () => {
  const data = resolve('data')
  const custom = resolve('custom trees')
  const parent = { path: resolve('repo'), id: 'project-a' }

  it('空配置使用数据目录，自定义路径按项目隔离', () => {
    expect(projectWorktreeDir(data, '', parent.id)).toBe(join(data, 'worktrees', parent.id))
    expect(projectWorktreeDir(data, ` ${custom} `, parent.id)).toBe(join(custom, parent.id))
    expect(projectWorktreeDir(data, custom, 'project-b')).toBe(join(custom, 'project-b'))
  })

  it('只接受服务端绝对路径或留空，拒绝越界项目 id', () => {
    expect(validWorktreeRoot('  ')).toBe(true)
    expect(validWorktreeRoot('../trees')).toBe(false)
    expect(validWorktreeRoot(custom + '\n')).toBe(false)
    expect(() => projectWorktreeDir(data, custom, '../other')).toThrow()
  })

  it('识别旧目录和之前的自定义根目录，排除其他项目和嵌套目录', () => {
    expect(matchesProjectTree(join(parent.path, '.worktree', 'feat'), parent)).toBe(true)
    expect(matchesProjectTree(join(custom, parent.id, 'feat'), parent)).toBe(true)
    expect(matchesProjectTree(join(custom, 'project-b', 'feat'), parent)).toBe(false)
    expect(matchesProjectTree(join(custom, parent.id, 'feat', 'child'), parent)).toBe(false)
  })
})
