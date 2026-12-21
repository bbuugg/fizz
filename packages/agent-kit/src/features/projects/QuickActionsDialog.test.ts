/** 防止添加快捷功能按钮跟列表滚走；列表项不能在封顶弹窗里被压缩而失去内部滚动。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./QuickActionsDialog.tsx', import.meta.url), 'utf8')
describe('快捷功能管理弹窗布局', () => {
  it('添加按钮在列表外的底部固定区，只有列表 overflow-y-auto', () => {
    const start = source.indexOf('data-quick-actions-list')
    const footer = source.indexOf('data-quick-actions-footer')
    expect(start).toBeGreaterThan(0)
    expect(footer).toBeGreaterThan(start)
    expect(source.slice(start, footer)).toContain('overflow-y-auto')
    expect(source.slice(start, footer)).not.toContain('setDraft(emptyDraft())')
    expect(source.slice(footer, source.indexOf('</DialogContent>', footer))).toContain('setDraft(emptyDraft())')
    expect(source.slice(footer - 50, footer + 180)).toContain('shrink-0')
  })
  it('列表项禁止收缩，单条编辑表单仍用窄弹窗', () => {
    expect(source).toContain('shrink-0 border border-border/70')
    expect(source).not.toContain('sm:max-w-[480px]')
  })
})
