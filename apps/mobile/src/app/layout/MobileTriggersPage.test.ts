/** 防回归：手机版定时任务页任何位置都不显示数量（统计行、分组计数、运行次数、已删除条数）。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const page = readFileSync(new URL('./MobileTriggersPage.tsx', import.meta.url), 'utf8')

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
