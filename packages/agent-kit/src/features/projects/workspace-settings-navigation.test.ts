/** 防回归：分类切换保留已访问页，保存期间不能切走，未知分类不能进入。 */
import { describe, expect, it } from 'vitest'
import { visitSettingsPage, type SettingsNavigation } from './workspace-settings-navigation'

const pages = ['general', 'worktrees', 'plugins'] as const
type Page = typeof pages[number]
const initial: SettingsNavigation<Page> = { active: 'general', visited: ['general'] }

describe('visitSettingsPage', () => {
  it('从菜单首次进入默认页也登记访问，返回后不能卸载名称草稿', () => {
    expect(visitSettingsPage({ active: 'general', visited: [] }, 'general', pages, false)).toEqual(initial)
  })
  it('首次切换记录新页面，原状态不变', () => {
    const next = visitSettingsPage(initial, 'worktrees', pages, false)
    expect(next).toEqual({ active: 'worktrees', visited: ['general', 'worktrees'] })
    expect(initial).toEqual({ active: 'general', visited: ['general'] })
  })
  it('返回旧页面不丢失已访问页，也不重复登记', () => {
    const next = visitSettingsPage(initial, 'worktrees', pages, false)
    expect(visitSettingsPage(next, 'general', pages, false)).toEqual({ active: 'general', visited: ['general', 'worktrees'] })
  })
  it('保存期间保留当前页与访问记录', () => {
    expect(visitSettingsPage(initial, 'plugins', pages, true)).toBe(initial)
  })
  it('点击当前页不产生新状态', () => {
    expect(visitSettingsPage(initial, 'general', pages, false)).toBe(initial)
  })
  it('不可用页面不能进入', () => {
    expect(visitSettingsPage(initial, 'plugins', ['general'], false)).toBe(initial)
  })
})
