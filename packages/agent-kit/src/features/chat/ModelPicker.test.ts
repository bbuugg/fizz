/** 防回归：宽屏三栏只展示当前 Agent 的模型与选项，锁定时只显示允许的 Agent 与收藏，窄屏保留分步选择。 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelPicker, type ModelPickerProps } from './ModelPicker'

const viewport = vi.hoisted(() => ({ mobile: false }))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({ useIsMobile: () => viewport.mobile }))
vi.mock('@fizz/agent-kit/features/chat/composer', () => ({ CHAT_PILL: '' }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))
// 在 Node 中直接渲染浮层内容，不挂载 Portal。
vi.mock('@fizz/ui/popover', () => {
  const slot = ({ children }: { children: ReactNode }) => children
  return { Popover: slot, PopoverTrigger: slot, PopoverContent: slot }
})

const agent = { id: 'agent', name: 'Agent A', command: 'test', models: [{ value: 'a', name: 'ACP Model' }] } as ModelPickerProps['acpAgents'][number]
const builtin = { backend: 'builtin', configId: 'cfg', modelId: 'b' } as const
const acp = { backend: 'acp', configId: 'agent', modelId: 'a' } as const

function render(patch: Partial<ModelPickerProps> = {}) {
  const onChange = vi.fn()
  const html = renderToStaticMarkup(createElement(ModelPicker, {
    desktopColumns: true,
    models: [{ id: 'cfg', name: 'Provider', models: [{ id: 'b', name: 'Built-in Model' }] }] as ModelPickerProps['models'],
    acpAgents: [agent], value: builtin, onChange,
    footer: 'Built-in options', asideForAcpAgent: () => 'ACP options', ...patch,
  }))
  expect(onChange).not.toHaveBeenCalled()
  return html
}

beforeEach(() => { viewport.mobile = false })

describe('会话选择器布局', () => {
  it('桌面端依次呈现 Agent 栏、模型和内置选项，选项在键盘选择区外', () => {
    const html = render()
    expect(html).toContain('role="tablist"')
    expect(html).toMatch(/aria-label="收藏".*aria-label="内置 Agent".*aria-label="Agent A"/s)
    expect(html).toContain('aria-label="收藏模型「Provider · Built-in Model」"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toMatch(/role="tablist".*placeholder="搜索模型".*Built-in Model.*Built-in options/s)
    expect(html).not.toContain('ACP options')
    expect(html).not.toContain('aria-label="返回"')
  })

  it('选中外部 Agent 时打开其模型和配置，不显示内置选项', () => {
    const html = render({ value: acp })
    expect(html).toContain('ACP Model')
    expect(html).toContain('ACP options')
    expect(html).not.toContain('Built-in options')
    expect(html).not.toContain('Built-in Model')
  })

  it('未选目标时只浏览内置列表，不应用选项', () => {
    const html = render({ value: null })
    expect(html).toContain('Built-in Model')
    expect(html).toContain('选择模型后可调整选项')
    expect(html).not.toContain('Built-in options')
  })

  it('预选下一轮 Agent 时不把选项操作发给当前绑定', () => {
    const html = render({ value: acp, pendingSwitch: true })
    expect(html).toContain('下次发送时切换 Agent')
    expect(html).not.toContain('ACP options')
  })

  it('只有一个 Agent 或锁定时仍显示收藏和允许的 Agent', () => {
    expect(render({ acpAgents: [] })).toMatch(/aria-label="收藏".*aria-label="内置 Agent"/s)
    const builtinHtml = render({ agentLocked: true, showAcp: false })
    expect(builtinHtml).toContain('role="tablist"')
    expect(builtinHtml).not.toContain('Agent A')
    expect(builtinHtml).toContain('Built-in options')
    const acpHtml = render({ agentLocked: true, lockedAgent: agent, value: acp })
    expect(acpHtml).toContain('role="tablist"')
    expect(acpHtml).not.toContain('内置 Agent')
    expect(acpHtml).toContain('ACP options')
  })

  it('手机未选择目标时仍从一级选择 Agent', () => {
    viewport.mobile = true
    const html = render({ value: null })
    expect(html).toContain('Agent A')
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('Built-in Model')
  })
})
