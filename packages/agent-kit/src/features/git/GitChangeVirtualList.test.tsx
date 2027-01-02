/** 防回归：暂存 / 更改区只挂载视口附近的行，长变更列表不一次性铺出全部 DOM。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { GitChange } from '@fizz/workspace/git'
import { VirtualChangeList } from './GitChangeVirtualList'

function changes(count: number): GitChange[] {
  return Array.from({ length: count }, (_, i) => ({
    path: `src/file-${String(i).padStart(4, '0')}.ts`,
    index: '.',
    worktree: 'M'
  }) as unknown as GitChange)
}

describe('Git 变更虚拟列表', () => {
  it('长列表在首屏只渲染视口窗口内的行，不铺出全部文件', () => {
    const list = changes(200)
    const html = renderToStaticMarkup(
      <VirtualChangeList
        changes={list}
        treeView={false}
        collapsed={new Set()}
        onToggleDir={() => {}}
        renderFile={(change) => <span>{change.path}</span>}
      />
    )
    expect(html).toContain('src/file-0000.ts')
    expect(html).not.toContain('src/file-0199.ts')
    const mounted = html.match(/data-virtual-row=""/g) ?? []
    expect(mounted.length).toBeGreaterThan(0)
    expect(mounted.length).toBeLessThan(50)
  })

  it('树状视图按目录行 + 展开子文件渲染，折叠目录的子文件不出现', () => {
    const list = changes(3).map((c, i) => ({ ...c, path: `dir/file-${i}.ts` })) as GitChange[]
    const collapsedHtml = renderToStaticMarkup(
      <VirtualChangeList
        changes={list}
        treeView
        collapsed={new Set(['dir'])}
        onToggleDir={() => {}}
        renderFile={(change) => <span>{change.path}</span>}
      />
    )
    expect(collapsedHtml).toContain('dir')
    expect(collapsedHtml).not.toContain('dir/file-0.ts')
    const expandedHtml = renderToStaticMarkup(
      <VirtualChangeList
        changes={list}
        treeView
        collapsed={new Set()}
        onToggleDir={() => {}}
        renderFile={(change) => <span>{change.path}</span>}
      />
    )
    expect(expandedHtml).toContain('dir/file-0.ts')
  })
})
