/** 防回归：Git 设置草稿只提交真正变化的键；清空 = 该作用域取消设置（null），并只在变化时提交。 */
import { describe, expect, it } from 'vitest'
import type { GitConfigResult } from '@fizz/workspace/git'
import { buildGitConfigUpdates, gitConfigDraftFrom, hasGitIdentity } from './git-config-draft'

const snapshot: GitConfigResult = {
  local: { 'user.name': ' 张三 ' },
  global: { 'user.name': '张三', 'user.email': 'zhang@example.com', 'pull.rebase': 'true' },
  effective: { 'user.name': '张三', 'user.email': 'zhang@example.com', 'pull.rebase': 'false' }
}

describe('gitConfigDraftFrom', () => {
  it('每个作用域一份草稿，未设置的键为空串', () => {
    const drafts = gitConfigDraftFrom(snapshot)
    expect(drafts.local['user.name']).toBe(' 张三 ')
    expect(drafts.local['user.email']).toBe('')
    expect(drafts.global['pull.rebase']).toBe('true')
    expect(drafts.global['core.autocrlf']).toBe('')
  })
})

describe('buildGitConfigUpdates', () => {
  it('未改动时返回空数组（含首尾空白差异）', () => {
    const drafts = gitConfigDraftFrom(snapshot)
    expect(buildGitConfigUpdates(snapshot, drafts)).toEqual([])
  })

  it('只提交变化项：清空为 null、文本去首尾空白、按作用域分开', () => {
    const drafts = gitConfigDraftFrom(snapshot)
    drafts.local['user.name'] = ''
    drafts.local['user.email'] = '  li@example.com '
    drafts.global['pull.rebase'] = 'false'
    drafts.global['fetch.prune'] = 'true'
    expect(buildGitConfigUpdates(snapshot, drafts)).toEqual([
      { scope: 'local', key: 'user.name', value: null },
      { scope: 'local', key: 'user.email', value: 'li@example.com' },
      { scope: 'global', key: 'pull.rebase', value: 'false' },
      { scope: 'global', key: 'fetch.prune', value: 'true' }
    ])
  })
})

describe('hasGitIdentity', () => {
  it('name 与 email 都有才算有身份；空白不算', () => {
    expect(hasGitIdentity({ 'user.name': '张三', 'user.email': 'a@b.c' })).toBe(true)
    expect(hasGitIdentity({ 'user.name': '  ', 'user.email': 'a@b.c' })).toBe(false)
    expect(hasGitIdentity({ 'user.name': '张三' })).toBe(false)
    expect(hasGitIdentity({})).toBe(false)
  })
})
