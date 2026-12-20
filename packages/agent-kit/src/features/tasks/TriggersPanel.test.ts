/** 防回归：桌面 / Web 定时任务页任何位置都不显示数量（统计行、分组计数、运行次数、已删除条数）。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const panel = readFileSync(new URL('./TriggersPanel.tsx', import.meta.url), 'utf8')

describe('TriggersPanel counts', () => {
  it('does not render counts anywhere on the page', () => {
    expect(panel).not.toContain('enabledCount')
    expect(panel).not.toContain('共 {total} 条')
    expect(panel).not.toContain("{n} 次")
    expect(panel).not.toContain('另有 {n} 条')
    expect(panel).not.toContain('byWorkspace.get(group.id)?.length')
    expect(panel).toContain('部分运行记录对应的会话已被删除，不再列出。')
  })
})
