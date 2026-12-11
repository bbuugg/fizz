/** 防回归：收起待发送列表时隐藏详情，展开后恢复；队列状态与操作入口保持可见。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { QueuedMessages } from './QueuedMessages'

const state = vi.hoisted(() => ({ collapsed: false }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (_initial: unknown) => [state.collapsed, (next: unknown) => {
    state.collapsed = typeof next === 'function'
      ? (next as (current: boolean) => boolean)(state.collapsed)
      : Boolean(next)
  }],
  useCallback: (callback: unknown) => callback,
  useId: () => 'queued-messages-test',
}))
vi.mock('@fizz/agent-kit/shared/components/ConfirmProvider', () => ({ useConfirm: () => async () => false }))
vi.mock('@fizz/agent-kit/shared/lib/supports-touch', () => ({ supportsTouch: () => false }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? `{${key}}`)),
}))
vi.mock('@fizz/agent-kit/features/chat/PendingSteers', () => ({ PendingSteerRows: () => null }))
vi.mock('@fizz/agent-kit/features/chat/QueuedRow', () => ({ QueuedRow: () => null }))
vi.mock('@fizz/agent-kit/features/chat/session-backend', () => ({ turnIsAcp: () => false }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return []
    return [child, ...elements(child.props.children as ReactNode)]
  })
}

function fixture() {
  const app = {
    pendingSteers: [],
    queuedMessages: [{ id: 'queued-1', text: 'hello', attachments: [] }],
    streaming: false,
    queuePaused: true,
    queuePausedReason: 'failed',
    pump: vi.fn(),
    setQueuePaused: vi.fn(),
    clearQueuedMessages: vi.fn(),
  } as unknown as AgentApp
  const render = () => QueuedMessages({ app, onEdit: vi.fn() })
  return { render }
}

beforeEach(() => { state.collapsed = false })

describe('待发送列表收起', () => {
  it('折叠时收起详情但保留队列状态和操作，展开后恢复详情', () => {
    const f = fixture()
    const before = elements(f.render())
    const collapse = before.find((el) => el.props['aria-label'] === '收起待发送列表')
    const list = before.find((el) => el.props.id === 'queued-messages-test')
    expect(collapse?.props['aria-expanded']).toBe(true)
    expect(list?.props.hidden).toBe(false)
    expect(before.some((el) => String(el.props.className).includes('bg-destructive/10'))).toBe(true)

    ;(collapse?.props.onClick as () => void)()

    const collapsed = elements(f.render())
    const expand = collapsed.find((el) => el.props['aria-label'] === '展开待发送列表')
    const collapsedList = collapsed.find((el) => el.props.id === 'queued-messages-test')
    expect(expand?.props['aria-expanded']).toBe(false)
    expect(collapsedList?.props.hidden).toBe(true)
    expect(collapsed.some((el) => String(el.props.className).includes('bg-destructive/10'))).toBe(false)
    expect(collapsed.some((el) => Children.toArray(el.props.children as ReactNode).includes('启动'))).toBe(true)

    ;(expand?.props.onClick as () => void)()
    const expanded = elements(f.render())
    expect(expanded.find((el) => el.props.id === 'queued-messages-test')?.props.hidden).toBe(false)
    expect(expanded.some((el) => String(el.props.className).includes('bg-destructive/10'))).toBe(true)
  })
})
