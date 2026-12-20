/** 防回归：普通模型标记不伪装成按钮，交接只在确认后提供可展开的详情。 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { AgentHandoff } from '@fizz/contracts/types'
import { MessageCheckpoint } from './MessageCheckpoint'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string, vars?: Record<string, string>) =>
  key.replace(/\{(\w+)\}/g, (_, name: string) => vars?.[name] ?? '') }))

function render(handoff?: AgentHandoff) {
  return renderToStaticMarkup(createElement(MessageCheckpoint, { model: 'Codex · GPT', from: 'Claude', handoff }))
}

describe('消息 Checkpoint', () => {
  it('模型只显示一次，切回内置模型不编造 ACP 回执', () => {
    const html = render()
    expect(html).toContain('data-slot="checkpoint"')
    expect(html.match(/Codex · GPT/g)).toHaveLength(1)
    expect(html).toContain('Claude')
    expect(html).not.toContain('<button')
  })
  it('同一 Agent 的连续轮次只显示实际查询次数', () => {
    const html = renderToStaticMarkup(createElement(MessageCheckpoint, { model: 'Codex', historyQueries: 2 }))
    expect(html).toContain('回查 2 次')
    expect(html).not.toContain('已交接')
    expect(html).not.toContain('<button')
  })
  it('新回执有独立查询详情，不把查询当作交接成功', () => {
    const html = renderToStaticMarkup(createElement(MessageCheckpoint, { model: 'Codex', handoff: { mode: 'unconfirmed' },
      history: { status: 'used', scope: 'prior', queries: 2, characters: 100, sources: [{ messageId: 'old', action: 'read' }] }
    }))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('回查 2 次')
    expect(html).toContain('交接未确认')
    expect(html).not.toContain('已交接')
  })
  it('投递未确认不显示成功状态', () => {
    const html = render({ mode: 'unconfirmed' })
    expect(html).toContain('交接未确认')
    expect(html).not.toContain('已交接')
  })
  it('增量交接可用按钮展开，默认折叠并明确提示截断', () => {
    const html = render({ mode: 'incremental', delivery: 'text', messages: 3, truncated: true, preview: 'private excerpt' })
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('已补充 3 条')
    expect(html).toContain('已截断')
    expect(html).not.toContain('private excerpt')
  })
})
