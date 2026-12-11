/** 防回归：选项列的键盘事件不能冒泡给 cmdk 误选模型；不取消按钮默认行为，Escape / Tab 留给浮层。 */
import { describe, expect, it, vi } from 'vitest'
import type { ReactElement, KeyboardEventHandler } from 'react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AcpAgentView } from '@fizz/contracts/agent-api'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useEffect: vi.fn() }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
import { AcpOptionsPanel } from './AcpOptionsPanel'

describe('ACP 选项键盘边界（纯事件桩，不渲染 DOM）', () => {
  const panel = () => AcpOptionsPanel({
    app: {
      conversations: [{ id: 'conv', backend: 'acp', configId: 'agent', acpModes: { current: 'build', available: [{ id: 'build' }] } }],
      activeConversationId: 'conv',
    } as unknown as AgentApp,
    agent: { id: 'agent' } as AcpAgentView,
  }) as ReactElement<{ onKeyDown?: KeyboardEventHandler }>

  it.each(['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'j', 'k'])('%s 不交给外层模型 Command，也不取消默认行为', (key) => {
    const event = { key, stopPropagation: vi.fn(), preventDefault: vi.fn() }
    const handler = panel().props.onKeyDown
    expect(handler).toBeTypeOf('function')
    handler?.(event as never)
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it.each(['Escape', 'Tab'])('%s 仍可交给浮层关闭与焦点管理', (key) => {
    const event = { key, stopPropagation: vi.fn(), preventDefault: vi.fn() }
    panel().props.onKeyDown?.(event as never)
    expect(event.stopPropagation).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})
