/** 只读预览使用宿主滚动条状态机，分页与滚动显隐不得让正文重建全部高亮节点。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./ReadOnlyFileText.tsx', import.meta.url), 'utf8')

describe('文件预览接线', () => {
  it('页码使用公共 Input 的 muted 变体，不自行拼描边背景', () => {
    expect(source).toMatch(/<Input\s+variant="muted"[^>]*name="page"/)
    expect(source).not.toContain('<input key={pageIndex}')
  })
  it('文件预览去除整个滚动层的 fade 遮罩，避免固定行号随横滚变淡', () => {
    const css = readFileSync(new URL('./read-only-file-text.css', import.meta.url), 'utf8')
    expect(css).toContain('[data-slot="code-block-content"]')
    expect(css).toContain('mask-image: none !important')
    expect(css).toContain('animation: none !important')
  })
  it('行号在同一滚动容器中横向固定，有底色遮住经过的正文', () => {
    const css = readFileSync(new URL('./read-only-file-text.css', import.meta.url), 'utf8')
    expect(source).toContain('data-file-text-preview')
    expect(source).toContain("import './read-only-file-text.css'")
    expect(css).toContain('[data-numbered]')
    expect(css).toContain('::before')
    expect(css).toContain('position: sticky')
    expect(css).toContain('inset-inline-start: 0')
    expect(css).toContain('background: var(--background)')
    expect(css).not.toContain('scrollLeft')
  })
  it('共用自动隐藏状态并把样式/事件挂到真正滚动的 pre 上', () => {
    expect(source).toContain('useAutoHideScrollbarState')
    expect(source).toContain('data-scrolling={scrolling')
    expect(source).toContain('onScroll={show}')
    expect(source).not.toMatch(/scrollbar-width|scrollbar-color|scrollbar-thin/)
  })
  it('正文只映射当前段，滚动条显隐时复用记忆化正文', () => {
    expect(source).toContain('canHighlightText')
    expect(source).toContain('pageOfLine')
    expect(source).toContain('const rows = useMemo(')
    expect(source).not.toContain("normalized.split('\\n')")
  })
})
