/** 防回归：手机版定时任务页任何位置都不显示数量（统计行、分组计数、运行次数、已删除条数）。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync(new URL('./MobileTriggersPage.tsx', import.meta.url), 'utf8')

describe('MobileTriggersPage header', () => {
  it('右上角刷新与新建按钮统一使用液态玻璃按钮', () => {
    const headerStart = page.indexOf('<header')
    const headerEnd = page.indexOf('</header>', headerStart)
    const header = page.slice(headerStart, headerEnd)
    expect((header.match(/<LiquidGlassButton/g) ?? []).length).toBe(2)
    // 标题贴近左侧大文字起点，不再在标题左边放日历图标
    expect(header).not.toContain('CalendarClock')
    expect(header).not.toContain('<span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground">')
    expect(header).toContain('text-[1.375rem] leading-8 font-semibold text-foreground')
    expect(header).toContain("aria-label={t('刷新')}")
    expect(header).toContain("aria-label={t('新建定时任务')}")
    expect(header).not.toContain('<button')
    expect(header).toContain('MOBILE_HEADER_GLASS_BUTTON')
    expect(header).toContain('tone="contrast"')
  })
})

describe('MobileTriggersPage project identity', () => {
  it('列表每行左侧显示项目图标，不再按项目分组或在详情里重复项目信息', () => {
    expect(page).toContain('WorkspaceBadge')
    expect(page).toContain('iconData={workspace.iconData}')
    expect(page).toContain('sortedTriggers.map(renderRow)')
    expect(page).not.toContain('byWorkspace')
    expect(page).not.toContain('workspaceNameOf')
    expect(page).not.toContain('FolderPlus')
    expect(page).not.toContain('每次触发都落在上面那个工作区')
  })
})

describe('MobileTriggersPage counts', () => {
  it('does not render counts anywhere on the page', () => {
    expect(page).not.toContain('enabledCount')
    expect(page).not.toContain('共 {total} 条')
    expect(page).not.toContain("{n} 次")
    expect(page).not.toContain('另有 {n} 条')
    expect(page).not.toContain('byWorkspace.get(group.id)?.length')
    expect(page).toContain('部分运行记录对应的会话已被删除，不再列出。')
  })
})
