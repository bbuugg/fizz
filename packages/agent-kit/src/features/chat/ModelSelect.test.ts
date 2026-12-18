/** 防回归：SSH / 容器项目直接进入内置模型且不能返回一级；选好内置模型即可调窗口。 */
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { ContextWindowSlider } from './ContextWindowSlider'
import { ModelSelect } from './ModelSelect'

const mocks = vi.hoisted(() => ({
  slider: null as ComponentProps<typeof ContextWindowSlider> | null,
  picker: null as { onChange?: (target: unknown) => void; lockedAgent?: unknown } | null,
}))

vi.mock('@fizz/agent-kit/features/chat/ModelPicker', () => ({
  ModelPicker: (props: { footer?: import('react').ReactNode; onChange?: (target: unknown) => void }) => {
    mocks.picker = props
    return props.footer ?? null
  },
}))
vi.mock('@fizz/agent-kit/features/chat/EffortSlider', () => ({
  EffortSlider: ({ label }: { label: string }) => createElement('span', { role: 'slider' }, label),
}))
vi.mock('@fizz/agent-kit/features/chat/AcpOptionsPanel', () => ({ AcpOptionsPanel: () => null, acpOptionsState: vi.fn() }))
vi.mock('@fizz/agent-kit/features/chat/ContextWindowSlider', () => ({
  ContextWindowSlider: (props: ComponentProps<typeof ContextWindowSlider>) => {
    mocks.slider = props
    return createElement('span', null, '本会话上下文窗口')
  },
}))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('@fizz/agent-kit/shared/hooks/use-app-context', () => ({
  useConversationPanelContext: () => ({ openSettingsTab: vi.fn() }),
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))

function render(patch: Partial<AgentApp> = {}) {
  const app = {
    activeConversationId: null,
    conversations: [], workspaces: [], acpAgents: [],
    runningConversations: {}, streaming: false, acpConfigLoading: false, preparingSend: false,
    models: [{ id: 'cfg', models: [{ id: 'model', contextWindow: 512_000 }] }],
    chatTarget: { backend: 'builtin', configId: 'cfg', modelId: 'model' },
    contextWindowOverride: 80_000,
    setContextWindow: vi.fn(),
    setChatTarget: vi.fn(),
    ...patch,
  } as unknown as AgentApp
  const html = renderToStaticMarkup(createElement(ModelSelect, { app }))
  return { app, html, slider: mocks.slider }
}

beforeEach(() => { mocks.slider = null; mocks.picker = null })

describe('工作区的模型选择范围', () => {
  const workspaces = [
    { id: 'ssh', remote: { hostId: 'host' } },
    { id: 'container', container: {} },
    { id: 'local' },
  ] as AgentApp['workspaces']

  it.each(['ssh', 'container'])('%s 草稿未选模型时也直接锁定内置二级', (activeWorkspaceId) => {
    render({ workspaces, activeWorkspaceId, chatTarget: null })
    expect(mocks.picker).toMatchObject({ showAcp: false, agentLocked: true, value: null })
    expect(mocks.picker).not.toHaveProperty('acpDisabledReason')
  })

  it('按会话自己的工作区限制选择，旧 ACP 目标不能带入内置二级', () => {
    render({
      workspaces, activeWorkspaceId: 'local', activeConversationId: 'existing',
      conversations: [{ id: 'existing', workspaceId: 'ssh', backend: 'acp', configId: 'agent' }] as AgentApp['conversations'],
      acpAgents: [{ id: 'agent' }] as AgentApp['acpAgents'],
      chatTarget: { backend: 'acp', configId: 'agent' },
    })
    expect(mocks.picker).toMatchObject({ showAcp: false, agentLocked: true, value: null })
    expect(mocks.picker?.lockedAgent).toBeUndefined()
  })

  it('本地会话生成中仍可选择下一条消息的 Agent', () => {
    const { app } = render({
      activeConversationId: 'busy', streaming: true, runningConversations: { busy: true },
      conversations: [{ id: 'busy', backend: 'builtin', workspaceId: 'local' }] as AgentApp['conversations'],
      workspaces,
    })
    const target = { backend: 'acp', configId: 'agent' }
    expect(mocks.picker).toMatchObject({ agentLocked: false, showAcp: true })
    mocks.picker?.onChange?.(target)
    expect(app.setChatTarget).toHaveBeenCalledWith(target)
  })

  it('本地项目仍可返回一级切换 Agent', () => {
    render({ workspaces, activeWorkspaceId: 'local' })
    expect(mocks.picker).toMatchObject({ desktopColumns: true, showAcp: true, agentLocked: false })
  })
})

describe('模型选择面板的上下文窗口', () => {
  it('外部 Agent 仍在回复时即可调整预选内置模型的两个滑块', () => {
    const { html } = render({ streaming: true, activeConversationId: 'busy',
      conversations: [{ id: 'busy', backend: 'acp', configId: 'old' }] as AgentApp['conversations'] })
    expect(html).toMatch(/role="slider">思考强度.*本会话上下文窗口/s)
  })
  it('草稿选好内置模型即可显示，沿用该草稿的值和保存入口', () => {
    const { app, html, slider } = render()
    expect(html).toMatch(/role="slider">思考强度.*本会话上下文窗口/s)
    expect(slider).toMatchObject({ maximum: 512_000, value: 80_000 })
    slider?.onChange(48_000)
    expect(app.setContextWindow).toHaveBeenCalledWith(48_000)
  })

  it('已有内置会话仍可调节', () => {
    render({ activeConversationId: 'existing', conversations: [{ id: 'existing', backend: 'builtin' }] as AgentApp['conversations'] })
    expect(mocks.slider).not.toBeNull()
  })

  it('切到更小模型时显示值不超过上限', () => {
    const { slider } = render({ contextWindowOverride: 600_000 })
    expect(slider?.value).toBe(512_000)
  })

  it.each([
    null,
    { backend: 'builtin', configId: 'cfg' },
    { backend: 'acp', configId: 'agent', modelId: 'model' },
  ] as AgentApp['chatTarget'][] )('目标未选完整或为 ACP 时不显示：%j', (chatTarget) => {
    render({ chatTarget })
    expect(mocks.slider).toBeNull()
  })
})

/** 防回归：探测在途不能把模型选择锁死；连点的中间那几次由 store 合并（见 `persistTarget`）。 */
describe('探测在途时切换模型', () => {
  const next = { backend: 'builtin', configId: 'cfg', modelId: 'next' } as const

  it('ACP 配置还在读：照常切', () => {
    const { app } = render({ acpConfigLoading: true })
    mocks.picker?.onChange?.(next)
    expect(app.setChatTarget).toHaveBeenCalledWith(next)
  })

  it('切 Agent 的握手期间仍然冻结', () => {
    const { app } = render({ preparingSend: true })
    mocks.picker?.onChange?.(next)
    expect(app.setChatTarget).not.toHaveBeenCalled()
  })
})
