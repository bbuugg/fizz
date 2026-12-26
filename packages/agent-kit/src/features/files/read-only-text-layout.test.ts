/** 防止大 lock 文件全文创建行节点、超长单行 JSON 进入 Shiki，以及分段丢字/定位错误。 */
import { describe, expect, it } from 'vitest'
import { buildTextLayout, canHighlightText, pageOfLine, MAX_PAGE_CHARS, MAX_PAGE_LINES } from './read-only-text-layout'

describe('只读文本预览预算', () => {
  it('短文件不分页，保留空行与结尾换行', () => {
    const layout = buildTextLayout('a\n\nb\n')
    expect(layout.pages).toHaveLength(1)
    expect(layout.lineCount).toBe(4)
    expect(layout.pages[0]).toMatchObject({ start: 0, end: 5, startLine: 1, endLine: 4 })
    expect(canHighlightText('const a = 1', 1)).toBe(true)
  })

  it('几十万行分段后可完整重建，单段节点数有上限', () => {
    const text = Array.from({ length: 40_000 }, (_, i) => `  "key-${i}": ${i},`).join('\n')
    const layout = buildTextLayout(text)
    expect(layout.pages.length).toBeGreaterThan(1)
    expect(layout.pages.map((page) => text.slice(page.start, page.end)).join('')).toBe(text)
    for (const page of layout.pages) {
      expect(page.end - page.start).toBeLessThanOrEqual(MAX_PAGE_CHARS)
      expect(page.endLine - page.startLine + 1).toBeLessThanOrEqual(MAX_PAGE_LINES)
    }
    expect(pageOfLine(layout.pages, 35_000)).toBeGreaterThan(0)
    const page = layout.pages[pageOfLine(layout.pages, 35_000)]
    expect(page.startLine).toBeLessThanOrEqual(35_000)
    expect(page.endLine).toBeGreaterThanOrEqual(35_000)
    expect(canHighlightText(text, layout.lineCount)).toBe(false)
  })

  it('压缩单行同样分页，不拆 Unicode 代理对，不做全文高亮', () => {
    const text = '{"data":"' + '🍁'.repeat(80_000) + '"}'
    const layout = buildTextLayout(text)
    expect(layout.pages.length).toBeGreaterThan(1)
    expect(layout.pages.map((page) => text.slice(page.start, page.end)).join('')).toBe(text)
    for (const page of layout.pages) {
      expect(page.startLine).toBe(1)
      expect(page.endLine).toBe(1)
      expect(page.end - page.start).toBeLessThanOrEqual(MAX_PAGE_CHARS)
      expect(text.slice(page.start, page.end)).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u)
    }
    expect(canHighlightText(text, 1)).toBe(false)
    expect(canHighlightText('x'.repeat(10_000), 1)).toBe(false)
  })

  it('字符数刚好达到分段上限，不多出空白尾段', () => {
    const text = 'x'.repeat(MAX_PAGE_CHARS * 4)
    const layout = buildTextLayout(text)
    expect(layout.pages).toHaveLength(4)
    expect(layout.pages.every((page) => page.end > page.start)).toBe(true)
    expect(buildTextLayout('').pages).toHaveLength(1)
  })

  it('分页边界的空行、尾换行与行号一致，定位越界会夹住', () => {
    const text = '\n'.repeat(4000)
    const layout = buildTextLayout(text)
    expect(layout.lineCount).toBe(4001)
    expect(layout.pages.map((page) => text.slice(page.start, page.end)).join('')).toBe(text)
    expect(layout.pages.at(-1)?.endLine).toBe(4001)
    expect(pageOfLine(layout.pages, -1)).toBe(0)
    expect(pageOfLine(layout.pages, Infinity)).toBe(layout.pages.length - 1)
    const line = layout.pages[1].startLine
    expect(pageOfLine(layout.pages, line)).toBe(1)
  })
})
