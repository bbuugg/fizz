/** 防回归：新对话选定内置模型即可调窗口，不依赖会话已创建；ACP / 未选模型时仍隐藏。 */
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { ContextWindowSlider } from './ContextWindowSlider'
import { ModelSelect } from './ModelSelect'

const mocks = vi.hoisted(() => ({ slider: null as ComponentProps<typeof ContextWindowSlider> | null }))

vi.mock('@fizz/agent-kit/features/chat/ModelPicker', () => ({
  ModelPicker: ({ footer }: { footer?: import('react').ReactNode }) => footer ?? null,
}))
vi.mock('@fizz/agent-kit/features/chat/ReasoningEffortPanel', () => ({ ReasoningEffortPanel: () => null }))
vi.mock('@fizz/agent-kit/features/chat/AcpOptionsPanel', () => ({ AcpOptionsPanel: () => null, acpOptionsState: vi.fn() }))
vi.mock('@fizz/agent-kit/features/chat/ContextWindowSlider', () => ({
  ContextWindowSlider: (props: ComponentProps<typeof ContextWindowSlider>) => {
    mocks.slider = props
    return createElement('span', null, '本会话上下文窗口')
  },
}))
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
    ...patch,
  } as unknown as AgentApp
  const html = renderToStaticMarkup(createElement(ModelSelect, { app }))
  return { app, html, slider: mocks.slider }
}

beforeEach(() => { mocks.slider = null })

describe('模型选择面板的上下文窗口', () => {
  it('草稿选好内置模型即可显示，沿用该草稿的值和保存入口', () => {
    const { app, html, slider } = render()
    expect(html).toContain('本会话上下文窗口')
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
