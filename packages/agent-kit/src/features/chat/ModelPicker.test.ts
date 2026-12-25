/** 防回归：宽屏内置选项放在底部，外部 Agent 使用右栏，窄屏保留分步选择。 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ModelPicker, type ModelPickerProps } from './ModelPicker'

const viewport = vi.hoisted(() => ({ mobile: false }))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({ useIsMobile: () => viewport.mobile }))
vi.mock('@fizz/agent-kit/features/chat/composer', () => ({ CHAT_PILL: '' }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))
const panelCapture = vi.hoisted(() => ({ lastProps: null as Record<string, unknown> | null }))
vi.mock('@fizz/ui/picker-panel', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fizz/ui/picker-panel')>()
  return {
    ...original,
    PickerPanel: (props: Record<string, unknown> & { children?: ReactNode }) => {
      panelCapture.lastProps = props
      return createElement(original.PickerPanel, props, props.children)
    }
  }
})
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
  it('长清单首屏只挂载可见范围和缓冲行，内置与 ACP 都不预建全部收藏按钮', () => {
    const models = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, value: `m${i}`, name: `Model ${i}` }))
    for (const value of [builtin, acp]) {
      const html = render({
        value, models: [{
          id: 'cfg', name: 'Provider', models, model: 'm0', kind: 'openai',
          hasApiKey: false, createdAt: 0, updatedAt: 0,
        }],
        acpAgents: [{ ...agent, models }],
      })
      expect(html).toContain('Model 0')
      expect(html.match(/aria-pressed=/g)?.length).toBeLessThan(30)
      expect(html).not.toContain('Model 299')
    }
  })

  it('桌面宽屏打开时把当前模型作为 cmdk 初始高亮 key 传给 PickerPanel，而不是默认第一项（防滚动被拉回顶部）', () => {
    const models = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, name: `Model ${i}` }))
    panelCapture.lastProps = null
    render({
      models: [{ id: 'cfg', name: 'Provider', models }] as ModelPickerProps['models'],
      value: { backend: 'builtin', configId: 'cfg', modelId: 'm40' },
    })
    expect((panelCapture.lastProps as Record<string, unknown> | null)?.['commandDefaultValue']).toBe(
      JSON.stringify(['builtin', 'cfg', 'm40'])
    )
  })

  it('只有并排模式开启定位过渡，两级模式切换 Agent 不播放左上角滑动动画', () => {
    panelCapture.lastProps = null
    render({ desktopColumns: false, value: null })
    expect(panelCapture.lastProps).toMatchObject({ animatePosition: false })
    panelCapture.lastProps = null
    render({ desktopColumns: true, value: builtin })
    expect(panelCapture.lastProps).toMatchObject({ animatePosition: true })
  })

  it('桌面端依次呈现 Agent 栏、模型和内置选项，选项在键盘选择区外', () => {
    const html = render()
    expect(html).toContain('role="tablist"')
    expect(html).toMatch(/aria-label="收藏".*aria-label="内置 Agent".*aria-label="Agent A"/s)
    expect(html).toContain('aria-label="收藏模型「Provider · Built-in Model」"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toMatch(/role="tablist".*placeholder="搜索模型".*Built-in Model.*Built-in options/s)
    expect(html).toMatch(/Built-in options.*>内置 Agent<\/span>/s)
    expect(html).not.toContain('w-56')
    expect(html).not.toContain('ACP options')
    expect(html).not.toContain('aria-label="返回"')
  })

  it('选中外部 Agent 时打开其模型和配置，不显示内置选项', () => {
    const html = render({ value: acp })
    expect(html).toContain('ACP Model')
    expect(html).toContain('ACP options')
    expect(html).toContain('w-56')
    expect(html).not.toContain('Built-in options')
    expect(html).not.toContain('Built-in Model')
  })

  it('未选目标时只浏览内置列表，不应用选项', () => {
    const html = render({ value: null })
    expect(html).toContain('Built-in Model')
    expect(html).toContain('选择模型后可调整选项')
    expect(html).not.toContain('Built-in options')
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
    expect(html).toContain('>收藏<')
    expect(html).toContain('Agent A')
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('Built-in Model')
  })

  it('手机锁定内置模型时可直接进入收藏并操作星标', () => {
    viewport.mobile = true
    const html = render({ agentLocked: true, showAcp: false })
    expect(html).toContain('aria-label="收藏"')
    expect(html).toContain('aria-label="收藏模型「Provider · Built-in Model」"')
    expect(html).not.toContain('Agent A')
  })

  it('设置类入口可在一级列表提供「不启用」项', () => {
    viewport.mobile = true
    const html = render({ desktopColumns: false, value: null, onClear: () => undefined, clearLabel: '不启用' })
    expect(html).toContain('不启用')
    expect(html).toContain('内置 Agent')
  })
})
