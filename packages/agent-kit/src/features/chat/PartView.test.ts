/** 防回归：消息列表内置工具和 ACP 工具的两条 diff 入口都必须显式关闭折行，不能漏接覆盖参数。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./PartView.tsx', import.meta.url), 'utf8')

describe('工具调用 diff 不折行', () => {
  it('内置与 ACP 两处 FileDiffView 都固定关闭折行', () => {
    const views = Array.from(source.matchAll(/<FileDiffView\b[\s\S]*?\/>/g), (match) => match[0])
    expect(views).toHaveLength(2)
    for (const view of views) expect(view).toContain('wordWrap={false}')
  })
})
