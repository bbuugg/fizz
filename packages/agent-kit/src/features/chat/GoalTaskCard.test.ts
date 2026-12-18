/** 防回归：畸形检查点不打崩视图；标题单行截断，状态和启停操作随任务名同行，指标收成一行。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginConversationTask, PluginTaskStatus } from '@fizz/contracts'
import { Button } from '@fizz/ui/button'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { GoalTaskCard, formatTokens, goalProgressView, localizedReason } from './GoalTaskCard'

const state = vi.hoisted(() => ({ view: null as unknown, busy: false }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial === null ? state.view : initial === false ? state.busy : initial, vi.fn()],
  useEffect: vi.fn(),
}))
vi.mock('@fizz/agent-kit/shared/components/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child)
    ? [child, ...elements(child.props.children as ReactNode)] : [])
}

function textOf(node: ReactNode): string {
  return Children.toArray(node).map(child => {
    if (typeof child === 'string' || typeof child === 'number') return String(child)
    return isValidElement<Record<string, unknown>>(child) ? textOf(child.props.children as ReactNode) : ''
  }).join(' ')
}

function renderTask(status: PluginTaskStatus = 'running') {
  const task: PluginConversationTask = {
    id: 'goal-1', pluginId: 'goal', kind: 'goal', conversationId: 'chat-1', workspaceId: 'workspace-1',
    title: '整理项目文档', status, data: null, rounds: 1, tokens: 120, elapsedMs: 1000,
    limits: { maxRounds: 20, maxDurationMs: 3600000, maxTokens: 500000 }, createdAt: 0, updatedAt: 0,
  }
  state.view = { conversationId: task.conversationId, task }
  return GoalTaskCard({ app: { activeConversationId: task.conversationId } as AgentApp })!
}

beforeEach(() => { state.view = null; state.busy = false })

describe('goal progress view', () => {
  it('handles missing and malformed checkpoints', () => {
    expect(goalProgressView(null)).toBeNull()
    expect(goalProgressView({ report: null })).toBeNull()
    expect(goalProgressView({ report: { criteria: [null, 1, {}, { text: 'wrong', done: 'yes' }] } })).toEqual({ summary: '', criteria: [] })
  })
  it('retains structured status with bounded display size', () => {
    const criteria = Array.from({ length: 40 }, (_, i) => ({ text: `criterion ${i}`, done: i === 0 }))
    const result = goalProgressView({ report: { summary: 'progress', criteria } })!
    expect(result.summary).toBe('progress')
    expect(result.criteria).toHaveLength(30)
    expect(result.criteria[0]).toEqual({ text: 'criterion 0', done: true })
  })
  it('formats large token counts compactly and keeps one language of the reason', () => {
    expect(formatTokens(3_508_587)).toBe('3.51M')
    expect(formatTokens(42_000)).toBe('42K')
    expect(formatTokens(120)).toBe('120')
    expect(localizedReason('用户已停止 / Stopped by user', 'zh')).toBe('用户已停止')
    expect(localizedReason('用户已停止 / Stopped by user', 'en')).toBe('Stopped by user')
    expect(localizedReason('network error', 'zh')).toBe('network error')
  })
})

describe('goal task layout', () => {
  it('truncates the title on one line and keeps status and controls beside it', () => {
    const card = renderTask()
    const header = Children.toArray(card.props.children)[0] as Element
    const row = elements(header)
    const title = row.find(el => el.type === 'h2')
    expect(title?.props.className).toContain('truncate')
    expect(title?.props.children).toBe('整理项目文档')
    expect(row.some(el => el.props.children === '执行中')).toBe(true)
    const controls = row.filter(el => el.type === Button)
    expect(controls).toHaveLength(2)
    expect(elements(card).filter(el => el.type === Button)).toEqual(controls)
    expect(controls.every(el => el.props.variant === 'ghost')).toBe(true)
    expect(controls.flatMap(el => Children.toArray(el.props.children as ReactNode))).toEqual(expect.arrayContaining(['暂停', '停止']))
  })

  it('puts rounds, tokens and time into one compact metric row', () => {
    const card = renderTask()
    const metrics = Children.toArray(card.props.children)[1] as Element
    const text = textOf(metrics).replace(/\s+/g, ' ')
    expect(text).toMatch(/1\s*\/\s*20/)
    expect(text).toContain('120 tokens')
    expect(text).toContain('{elapsed}/{total} 分钟')
  })

  it.each<PluginTaskStatus>(['paused', 'waiting', 'failed'])('shows inline resume and stop controls when %s', status => {
    const card = renderTask(status)
    const header = Children.toArray(card.props.children)[0] as Element
    const controls = elements(header).filter(el => el.type === Button)
    expect(controls).toHaveLength(2)
    expect(controls.flatMap(el => Children.toArray(el.props.children as ReactNode))).toEqual(expect.arrayContaining(['恢复', '停止']))
  })

  it.each<PluginTaskStatus>(['completed', 'stopped'])('hides controls when %s', status => {
    expect(elements(renderTask(status)).some(el => el.type === Button)).toBe(false)
  })

  it('keeps controls disabled while an operation is in flight', () => {
    state.busy = true
    const controls = elements(renderTask()).filter(el => el.type === Button)
    expect(controls).toHaveLength(2)
    expect(controls.every(el => el.props.disabled === true)).toBe(true)
  })
})
