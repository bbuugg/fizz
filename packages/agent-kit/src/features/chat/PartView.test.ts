/** 防回归：两条 diff 入口都要关闭折行；ACP 展开要保留完整命令，不能因只有头部明细吞掉原始参数/结果。 */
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

describe('ACP 工具展开内容', () => {
  const acpDirect = source.slice(source.indexOf('function renderAcpDirect('), source.indexOf('function renderAdaptedDirect('))

  it('完整命令独立回声，不限于没有 content 输出的分支', () => {
    expect(acpDirect).toMatch(/\n  if \(command\) nodes\.unshift\(<TerminalOutput key="command" text=\{`\$ \$\{command\}`\}/)
  })

  it('没有实际内容时回退，不能只凭头部 detail 生成空直显区域', () => {
    expect(acpDirect).toContain('if (nodes.length === 0) return null')
    expect(acpDirect).not.toContain('nodes.length === 0 && !detail')
  })
})
