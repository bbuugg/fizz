/** 防回归：符号栏始终等宽且保留左侧色条；并排视图关闭折行后整栏可横向滚动，空白侧占满一行、区段与折叠行不会错位。静态断言不代替浏览器布局验证。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { DiffRowLine } from '@fizz/agent-kit/shared/lib/diff'
import { SplitRows, UnifiedRows } from './DiffRows'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string) => text
}))

const lines: DiffRowLine[] = [
  { kind: 'line', type: 'context', text: 'unchanged', oldNo: 1, newNo: 1 },
  { kind: 'line', type: 'del', text: 'before', oldNo: 2 },
  { kind: 'line', type: 'add', text: 'after', newNo: 2 }
]

function expectAlignedGutter(html: string) {
  const signs = Array.from(html.matchAll(/<span class="([^"]*)">([+− ])<\/span>/g))
  expect(signs).toHaveLength(3)
  for (const sign of signs) {
    expect(sign[1]).toContain('w-[calc(1ch+0.5rem)]')
    expect(sign[1]).toContain('shrink-0')
    expect(sign[1]).toContain('whitespace-pre')
  }
  expect(html).toContain('border-emerald-500')
  expect(html).toContain('border-red-500')
  expect(html).toContain('border-transparent')
  expect(html).not.toContain('border-border/60')
  expect(html).toContain('text-emerald-500')
  expect(html).toContain('text-red-500')
}

describe('Diff 符号栏等宽且不改变左边条', () => {
  it.each([false, true])('统一视图只统一符号栏宽度（sticky=%s）', (sticky) => {
    const html = renderToStaticMarkup(
      <UnifiedRows rows={lines} wrap={!sticky} stickyGutter={sticky} isOpen={() => false} onToggleGap={() => {}} />
    )
    expectAlignedGutter(html)
    expect(html.match(/border-l-2/g)).toHaveLength(3)
    if (sticky) expect(html).toContain('sticky left-[calc(var(--diff-no-w,2.25rem)*2)]')
  })

  it('并排视图只统一符号栏宽度，空白侧保持原样', () => {
    const html = renderToStaticMarkup(
      <SplitRows rows={lines.map((line) => ({ kind: 'row', left: line }))} isOpen={() => false} onToggleGap={() => {}} />
    )
    expectAlignedGutter(html)
    expect(html.match(/border-l-2/g)).toHaveLength(3)
    expect(html.match(/class="min-w-0 bg-muted\/30"/g)).toHaveLength(3)
  })

  it('未修改折叠栏保持透明边条，展开后的符号栏仍然等宽', () => {
    const html = renderToStaticMarkup(
      <UnifiedRows
        rows={[{ kind: 'gap', key: 'context', count: 3, lines }]}
        wrap={false}
        stickyGutter
        isOpen={() => true}
        onToggleGap={() => {}}
      />
    )
    expectAlignedGutter(html)
    expect(html).toContain('border-l-2 border-transparent bg-muted/40')
    expect(html).toContain('sticky left-0 inline-flex')
  })
})

describe('并排视图折行开关', () => {
  it('关闭折行后两栏各自滚动，行号与符号固定，不给每一行单独创建滚动区', () => {
    const html = renderToStaticMarkup(
      <SplitRows
        rows={lines.map((line) => ({ kind: 'row', left: line }))}
        wrap={false}
        isOpen={() => false}
        onToggleGap={() => {}}
      />
    )
    expect(html.match(/overflow-x-auto/g)).toHaveLength(2)
    expect(html).toContain('aria-label="修改前代码"')
    expect(html).toContain('aria-label="修改后代码"')
    expect(html.match(/tabindex="0"/g)).toHaveLength(2)
    expect(html).toContain('min-w-max')
    expect(html).toContain('shrink-0 whitespace-pre')
    expect(html).not.toContain('whitespace-pre-wrap')
    expect(html.match(/sticky left-0 z-10 bg-surface-1/g)).toHaveLength(3)
    expect(html).toContain('sticky left-[calc(var(--diff-no-w,2.25rem)+2px)]')
    // 两侧都有明确的一倍行高，缺少对应行的一侧也不能折叠成零。
    expect(html.match(/\bh-lh\b/g)).toHaveLength(6)
    expect(html.match(/class="min-w-0 bg-muted\/30 h-lh"/g)).toHaveLength(3)
    expectAlignedGutter(html)
  })

  it.each([false, true])('折叠上下文、多个区段和空行在两栏中保留相同顺序（open=%s）', (open) => {
    const html = renderToStaticMarkup(
      <SplitRows
        rows={[
          { kind: 'header', text: '@@ -1,3 +1,3 @@' },
          { kind: 'gap', key: 'context', count: 3, rows: [{ kind: 'row', left: lines[0], right: lines[0] }] },
          { kind: 'header', text: '@@ -20 +20 @@' },
          { kind: 'row', left: { ...lines[1]!, text: '' }, right: lines[2] }
        ]}
        wrap={false}
        isOpen={() => open}
        onToggleGap={() => {}}
      />
    )
    expect(html.match(/overflow-x-auto/g)).toHaveLength(2)
    expect(html.match(/@@ -1,3 \+1,3 @@/g)).toHaveLength(2)
    expect(html.match(/@@ -20 \+20 @@/g)).toHaveLength(2)
    expect(html.match(new RegExp(`aria-expanded="${open}"`, 'g'))).toHaveLength(2)
    expect(html.match(/unchanged/g) ?? []).toHaveLength(open ? 2 : 0)
    expect(html).toContain('sticky left-0 inline-flex')
    expect(html).not.toContain('whitespace-pre-wrap')
  })

  it('开启折行仍使用逐行双列网格，长行换行并由同一网格对齐高度', () => {
    const html = renderToStaticMarkup(
      <SplitRows rows={[{ kind: 'row', left: lines[1], right: lines[2] }]} wrap isOpen={() => false} onToggleGap={() => {}} />
    )
    expect(html).toContain('grid grid-cols-2')
    expect(html).toContain('whitespace-pre-wrap break-words')
    expect(html).not.toContain('overflow-x-auto')
  })
})
