/** 防回归：改动汇总只保留文件名打开入口，不再给双形态文档添加眼睛按钮；区外文件与无打开能力时仍不可点。静态渲染不代替浏览器交互验收。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FileChangeSummary } from './file-change-summary'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (key: string) => key
}))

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
})
