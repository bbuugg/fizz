/** 防回归：单选候选在行内展开，只有当前值高亮，按键不能误选外层模型。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactElement, type KeyboardEventHandler } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AcpAgentView } from '@fizz/contracts/agent-api'

const disclosureState = vi.hoisted(() => ({
  expanded: null as string | null,
  setExpanded: vi.fn(),
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useCallback: (fn: unknown) => fn,
  useEffect: vi.fn(),
  useState: vi.fn(() => [disclosureState.expanded, disclosureState.setExpanded]),
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
import { AcpOptionsPanel } from './AcpOptionsPanel'

beforeEach(() => {
  disclosureState.expanded = null
  disclosureState.setExpanded.mockClear()
})

describe('ACP 选项键盘边界（纯事件桩，不渲染 DOM）', () => {
  const panel = () => AcpOptionsPanel({
    app: {
      conversations: [{ id: 'conv', backend: 'acp', configId: 'agent', acpModes: { configId: 'mode', current: 'build', available: [{ id: 'build' }] } }],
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

  it('候选列表展开时 Escape 先收起列表，不关闭外层选择器', () => {
    disclosureState.expanded = 'mode-agent-mode'
    const event = { key: 'Escape', stopPropagation: vi.fn(), preventDefault: vi.fn() }
    panel().props.onKeyDown?.(event as never)
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(disclosureState.setExpanded).toHaveBeenCalledWith(null)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})

/**
 * 防回归：ACP 二级里这一列**常驻**，宽度不随内容伸缩。按内容决定列在不在的话，切到没有
 * configOptions 的模型时，模型列表会先被加宽、回来又缩回去，看起来闪一下。
 *
 * 用 props 树与静态标记检查布局和选项状态，不依赖浏览器 DOM 环境。
 */
describe('ACP 选项列常驻、内容按状态收敛', () => {
  const tree = (appOverride: Record<string, unknown> = {}): unknown => {
    return AcpOptionsPanel({
      app: {
        conversations: [{ id: 'conv', backend: 'acp', configId: 'agent' }],
        activeConversationId: 'conv',
        ...appOverride,
      } as unknown as AgentApp,
      agent: { id: 'agent' } as AcpAgentView,
    })
  }

  /** 收集节点树里所有 `role`（组件是纯 props 结构，没有 DOM 环境） */
  const collectRoles = (node: unknown, acc: string[] = []): string[] => {
    if (node === null || node === undefined || typeof node !== 'object') return acc
    if (Array.isArray(node)) {
      for (const child of node) collectRoles(child, acc)
      return acc
    }
    const props = (node as { props?: Record<string, unknown> }).props
    if (!props) return acc
    if (typeof props.role === 'string') acc.push(props.role)
    collectRoles(props.children, acc)
    return acc
  }

  /** 收集节点树里的纯文本（`useT` 在测试里就是原样返回中文，见文件头的 mock） */
  const collectText = (node: unknown, acc: string[] = []): string[] => {
    if (typeof node === 'string') {
      acc.push(node)
      return acc
    }
    if (node === null || node === undefined || typeof node !== 'object') return acc
    if (Array.isArray(node)) {
      for (const child of node) collectText(child, acc)
      return acc
    }
    const props = (node as { props?: Record<string, unknown> }).props
    if (props) collectText(props.children, acc)
    return acc
  }

  it('没有任何配置项：列在，内容区给空状态', () => {
    const node = tree()
    expect(node).not.toBeNull()
    expect(collectRoles(node)).not.toContain('status')
    expect(collectText(node)).toContain('没有可配置项')
  })

  it('旧会话只有无 configId 的模式时显示空状态', () => {
    const node = tree({ conversations: [{ id: 'conv', backend: 'acp', configId: 'agent',
      acpModes: { current: 'high', available: [{ id: 'high', name: 'Thinking: high' }] },
    }] })
    expect(collectText(node)).toContain('没有可配置项')
  })

  it('加载中：列在，内容换成居中 loading', () => {
    expect(collectRoles(tree({ acpConfigLoading: true }))).toContain('status')
  })

  it('读取失败：列在，显示错误', () => {
    expect(collectRoles(tree({ acpConfigError: 'boom' }))).toContain('alert')
  })

  it('有配置项：不显示 loading', () => {
    const node = tree({
      conversations: [
        {
          id: 'conv',
          backend: 'acp',
          configId: 'agent',
          acpModes: { configId: 'mode', current: 'build', available: [{ id: 'build' }] },
        },
      ],
    })
    expect(collectRoles(node)).not.toContain('status')
  })

  it('单选项在行内展开候选值，点击选项后收起', () => {
    const app = {
      conversations: [{
        id: 'conv',
        backend: 'acp',
        configId: 'agent',
          acpModes: {
          configId: 'mode',
          current: 'build',
            available: [{ id: 'build', name: 'Build' }, { id: 'plan', name: 'Plan' }],
          },
          acpThoughtLevel: {
            name: 'Effort', current: 'low',
            options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }],
          },
      }],
      activeConversationId: 'conv',
      setAcpAgentMode: vi.fn().mockResolvedValue({ ok: true }),
    } as unknown as AgentApp
    const agent = { id: 'agent' } as AcpAgentView
    const collapsed = renderToStaticMarkup(createElement(AcpOptionsPanel, { app, agent }))
    expect(collapsed).toContain('aria-expanded="false"')
    expect(collapsed).not.toContain('Plan')
    expect(collapsed).not.toContain('data-slot="dropdown-menu-content"')

    disclosureState.expanded = 'mode-agent-mode'
    const expanded = renderToStaticMarkup(createElement(AcpOptionsPanel, { app, agent }))
    expect(expanded.match(/aria-expanded="true"/g)).toHaveLength(1)
    expect(expanded.indexOf('模式')).toBeLessThan(expanded.indexOf('Plan'))
    expect(expanded.indexOf('Plan')).toBeLessThan(expanded.indexOf('Effort'))
    expect(expanded).not.toContain('High')
    expect(expanded).not.toContain('radio')
    expect(expanded).toMatch(/<button [^>]*aria-current="true"[^>]*bg-foreground\/10[^>]*>Build<\/button>/)
    expect(expanded).toMatch(/<button [^>]*aria-current="false"[^>]*>Plan<\/button>/)

    const optionTree = AcpOptionsPanel({ app, agent })
    const findOptionRow = (node: unknown): { onPick?: (value: string) => void } | undefined => {
      if (node === null || node === undefined || typeof node !== 'object') return undefined
      if (Array.isArray(node)) {
        for (const child of node) {
          const found = findOptionRow(child)
          if (found) return found
        }
        return undefined
      }
      const element = node as { type?: { name?: string }; props?: Record<string, unknown> }
      if (element.type?.name === 'OptionRow' && element.props?.option) {
        return element.props as { onPick?: (value: string) => void }
      }
      return findOptionRow(element.props?.children)
    }
    const optionRow = findOptionRow(optionTree)
    optionRow?.onPick?.('build')
    expect(disclosureState.setExpanded).toHaveBeenCalledWith(null)
    expect(app.setAcpAgentMode).not.toHaveBeenCalled()
    disclosureState.setExpanded.mockClear()
    optionRow?.onPick?.('plan')
    expect(disclosureState.setExpanded).toHaveBeenCalledWith(null)
    expect(app.setAcpAgentMode).toHaveBeenCalledWith('agent', 'conv', 'plan')
  })

  it('boolean 配置仍显示开关，不展开候选列表', () => {
    const html = renderToStaticMarkup(createElement(AcpOptionsPanel, {
      app: {
        conversations: [{
          id: 'conv',
          backend: 'acp',
          configId: 'agent',
          acpOptions: {
            options: [{ configId: 'sandbox', name: 'Sandbox', kind: 'boolean', current: true, options: [] }],
          },
        }],
        activeConversationId: 'conv',
      } as unknown as AgentApp,
      agent: { id: 'agent' } as AcpAgentView,
    }))
    expect(html).toContain('role="switch"')
    expect(html).not.toContain('aria-expanded')
    expect(html).not.toContain('role="radiogroup"')
  })
})
