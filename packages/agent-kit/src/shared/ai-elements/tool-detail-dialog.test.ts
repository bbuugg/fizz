/** 防回归：手机端工具全文弹窗不显示描述，复制按钮无需点击内容或悬停即可使用。 */
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Tool, ToolHeader } from './tool'

const mocks = vi.hoisted(() => ({ mobile: true }))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({
  useIsMobile: () => mocks.mobile
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string) => text
}))
// Node 下不挂载 Portal：直接渲染弹窗子树，检查未经内容区点击的初始 UI。
vi.mock('@fizz/ui/dialog', () => ({
  Dialog: ({ children }: { children?: ReactNode }) => children,
  DialogContent: ({ children }: { children?: ReactNode }) =>
    createElement('section', { 'data-tool-detail-dialog': true }, children),
  DialogHeader: ({ children }: { children?: ReactNode }) => createElement('header', null, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement('h2', null, children),
  DialogDescription: ({ children }: { children?: ReactNode }) =>
    createElement('p', { 'data-tool-detail-description': true }, children)
}))

function render(detail: string | undefined = 'git status --short') {
  return renderToStaticMarkup(createElement(Tool, null,
    createElement(ToolHeader, {
      title: '查看工作区状态', type: 'tool-run_command', state: 'output-available', detail
    })
  ))
}

beforeEach(() => { mocks.mobile = true })

describe('工具全文弹窗', () => {
  it('初始渲染就显示复制按钮，并保留可选中的完整内容', () => {
    const html = render()
    expect(html).toContain('data-tool-detail-dialog')
    expect(html).toMatch(/<button[^>]*aria-label="复制"/)
    expect(html).toContain('data-selectable')
    expect(html).toContain('git status --short')
  })

  it('只保留标题和内容，不再渲染描述文案', () => {
    const html = render()
    expect(html).toContain('<h2>查看工作区状态</h2>')
    expect(html).not.toContain('data-tool-detail-description')
    expect(html).not.toContain('点击内容会显示复制按钮')
  })

  it('桌面端和没有明细的工具行仍不渲染全文弹窗', () => {
    mocks.mobile = false
    expect(render()).not.toContain('data-tool-detail-dialog')
    mocks.mobile = true
    expect(render('')).not.toContain('data-tool-detail-dialog')
  })
})
