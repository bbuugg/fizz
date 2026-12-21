/** 防回归：改动汇总只保留文件名打开入口；开合前先暂停贴底，避免列表变高时把正在查看的消息拽走。静态渲染与事件回调断言不代替浏览器交互验收。 */
import { Children, isValidElement, useState, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FileChangeSummary } from './file-change-summary'
import { useConversationOptional } from './conversation'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: vi.fn(react.useState) }
})

vi.mock('./conversation', () => ({ useConversationOptional: vi.fn(() => null) }))

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (key: string) => key
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useConversationOptional).mockReturnValue(null)
})

function buttons(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return []
    return [
      ...(child.type === 'button' ? [child] : []),
      ...buttons(child.props.children as ReactNode)
    ]
  })
}

describe('FileChangeSummary open actions', () => {
  it.each(['DESIGN.md', 'index.html', 'logo.svg', 'main.ts'])('only renders the filename button for %s', (path) => {
    const html = renderToStaticMarkup(
      <FileChangeSummary changes={[{ path, additions: 6, deletions: 2 }]} onOpen={vi.fn()} />
    )
    expect(html.match(/<button\b/g)).toHaveLength(1)
    expect(html).toContain(`>${path}</button>`)
    expect(html).toContain('type="button"')
    expect(html).toContain('+6')
    expect(html).toContain('−2')
    expect(html).not.toContain('lucide-eye')
  })

  it('keeps outside-workspace files and files without an open handler non-interactive', () => {
    const changes = [{ path: '/other/DESIGN.md', additions: 1, deletions: 0 }]
    for (const onOpen of [undefined, vi.fn()]) {
      const html = renderToStaticMarkup(
        <FileChangeSummary changes={changes} workspaceRoot="/workspace" onOpen={onOpen} />
      )
      expect(html).not.toContain('<button')
      expect(html).toContain('项目外')
    }
    const html = renderToStaticMarkup(
      <FileChangeSummary changes={[{ path: 'DESIGN.md', additions: 1, deletions: 0 }]} />
    )
    expect(html).not.toContain('<button')
    expect(html).toContain('DESIGN.md')
  })

  it('preserves collapsed rows and the expand action', () => {
    const html = renderToStaticMarkup(
      <FileChangeSummary
        changes={['a.md', 'b.html', 'c.svg', 'd.ts'].map((path) => ({ path, additions: 1, deletions: 0 }))}
        onOpen={vi.fn()}
      />
    )
    expect(html.match(/<button\b/g)).toHaveLength(4)
    expect(html).toContain('显示另外 {count} 个文件')
    expect(html).not.toContain('d.ts')
  })

  it.each([false, true])('pauses follow before changing expanded=%s', (expanded) => {
    const order: string[] = []
    const holdScroll = vi.fn(() => { order.push('hold') })
    const setExpanded = vi.fn()
    vi.mocked(useConversationOptional).mockReturnValue({
      isAtBottom: true,
      scrollToBottom: vi.fn(),
      holdScroll
    })
    vi.mocked(useState).mockImplementationOnce(() => [expanded, (next) => {
      order.push('toggle')
      setExpanded(typeof next === 'function' ? next(expanded) : next)
    }])
    const tree = FileChangeSummary({
      changes: ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((path) => ({ path, additions: 1, deletions: 0 }))
    })
    const toggle = buttons(tree).at(-1)!
    ;(toggle.props.onClick as () => void)()

    expect(order).toEqual(['hold', 'toggle'])
    expect(setExpanded).toHaveBeenCalledWith(!expanded)
    expect(toggle.props['aria-expanded']).toBe(expanded)
  })

  it('can expand outside a conversation', () => {
    const setExpanded = vi.fn()
    vi.mocked(useState).mockImplementationOnce(() => [false, setExpanded])
    const tree = FileChangeSummary({
      changes: ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map((path) => ({ path, additions: 1, deletions: 0 }))
    })
    ;(buttons(tree).at(-1)!.props.onClick as () => void)()
    expect(setExpanded).toHaveBeenCalledOnce()
  })
})
