/** 防回归：分支清单很长时只挂载视口与缓冲行，不再把几百条分支全渲染进面板。 */
import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { BranchPicker } from './BranchPicker'

vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('@fizz/agent-kit/features/chat/composer', () => ({ CHAT_PILL: '' }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))
const pickerCapture = vi.hoisted(() => ({
  panelProps: null as Record<string, unknown> | null,
  virtualProps: null as Record<string, unknown> | null
}))
vi.mock('@fizz/ui/picker-panel', async (importOriginal) => {
  const original = await importOriginal<typeof import('@fizz/ui/picker-panel')>()
  return {
    ...original,
    PickerPanel: (props: Record<string, unknown> & { children?: ReactNode }) => {
      pickerCapture.panelProps = props
      return createElement(original.PickerPanel, props, props.children)
    },
    VirtualPickerList: (props: Record<string, unknown>) => {
      pickerCapture.virtualProps = props
      return createElement(original.VirtualPickerList as ComponentType<Record<string, unknown>>, props)
    }
  }
})
// 在 Node 中直接渲染浮层内容，不挂载 Portal。
vi.mock('@fizz/ui/popover', () => {
  const slot = ({ children }: { children: ReactNode }) => children
  return { Popover: slot, PopoverTrigger: slot, PopoverContent: slot }
})

describe('分支选择器虚拟列表', () => {
  it('长清单只挂载可见范围和缓冲行', () => {
    const branches = Array.from({ length: 300 }, (_, i) => `branch-${i}`)
    const html = renderToStaticMarkup(
      createElement(BranchPicker, {
        branch: 'branch-5',
        isRepo: true,
        branches: { current: 'branch-5', head: 'abc', branches, remotes: [], tags: [] },
        onCheckout: () => {}
      })
    )
    expect(html).toContain('branch-0')
    expect(html).not.toContain('branch-299')
    expect((html.match(/aria-label="复制分支名/g) ?? []).length).toBeLessThan(30)
    // 仍然撑出完整高度，滚动条长度不随窗口化变短
    expect(html).toContain('padding-bottom')
  })

  it('打开时把当前分支同时传给虚拟列表 scrollToKey 与 cmdk commandDefaultValue，防止停在列表顶部', () => {
    const branches = Array.from({ length: 300 }, (_, i) => `branch-${i}`)
    pickerCapture.panelProps = null
    pickerCapture.virtualProps = null
    renderToStaticMarkup(
      createElement(BranchPicker, {
        branch: 'branch-250',
        isRepo: true,
        branches: { current: 'branch-250', head: 'abc', branches, remotes: [], tags: [] },
        onCheckout: () => {}
      })
    )
    expect((pickerCapture.virtualProps as Record<string, unknown> | null)?.['scrollToKey']).toBe('local:branch-250')
    expect((pickerCapture.panelProps as Record<string, unknown> | null)?.['commandDefaultValue']).toBe('local:branch-250')
  })

  it('有更改的分支在分支名后显示领先 / 落后徽标', () => {
    const html = renderToStaticMarkup(
      createElement(BranchPicker, {
        branch: 'main',
        isRepo: true,
        branches: {
          current: 'main',
          head: 'abc',
          branches: ['main', 'feature/x'],
          remotes: [],
          tags: [],
          tracking: {
            main: { upstream: 'origin/main', ahead: 2, behind: 1 },
            'feature/x': { upstream: 'origin/feature/x', ahead: 0, behind: 0 }
          }
        },
        onCheckout: () => {}
      })
    )
    expect(html).toContain('↑2')
    expect(html).toContain('↓1')
    // 与上游齐平的分支不画 0/0 的假徽标
    expect(html).not.toContain('↑0')
    expect(html).not.toContain('↓0')
  })
})
