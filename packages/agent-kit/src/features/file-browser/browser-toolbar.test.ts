/**
 * 防回归：窄面板下工具栏按**容器宽度**换行，面包屑占满一行并允许内部滚动。
 *
 * 类名跟着工具栏搬到了共享层；`@container` 定义在组合体根节点上。源码检查不代替
 * 浏览器布局验证，只防「把容器查询改回视口断点」这类退化。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('文件浏览器窄面板工具栏', () => {
  const toolbar = source('./browser-toolbar.tsx')
  const shell = source('./file-browser.tsx')

  it('按面板宽度换行，而不是依赖浏览器视口宽度', () => {
    expect(shell).toContain('@container/file-browser')
    expect(toolbar).toContain(
      'flex flex-wrap shrink-0 items-center gap-1 px-2 py-1.5 @2xl/file-browser:flex-nowrap'
    )
    expect(toolbar).toContain('flex basis-full min-w-24 flex-1 items-center gap-0.5 overflow-x-auto')
    expect(toolbar).toContain('@2xl/file-browser:basis-auto')
  })

  it('路径栏在小面板占满一行并允许内部滚动，避免被相邻按钮压扁', () => {
    expect(toolbar).toContain('basis-full min-w-24')
    expect(toolbar).toContain('overflow-x-auto')
    // 多级路径溢出时只做内部滚动，不画横向滚动条
    expect(toolbar).toContain('overflow-x-auto no-scrollbar')
  })

  it('视图切换位于额外入口之后，并在换行时保持靠右', () => {
    const extra = toolbar.indexOf('{extra}')
    const view = toolbar.indexOf("label={viewIsGrid ? '切换为列表视图' : '切换为网格视图'}")
    expect(extra).toBeGreaterThan(-1)
    expect(view).toBeGreaterThan(extra)
    expect(toolbar.slice(extra, view)).toContain('ml-auto flex shrink-0 items-center')
  })
})
