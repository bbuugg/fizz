/** 防回归：窄文件面板的操作栏另起一行，路径栏保留可读宽度；源码检查不代替浏览器布局验证。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./FileManagerPanel.tsx', import.meta.url), 'utf8')

describe('文件管理器窄面板工具栏', () => {
  it('按面板宽度换行，而不是依赖浏览器视口宽度', () => {
    expect(source).toContain('@container/file-manager')
    expect(source).toContain('flex flex-wrap shrink-0 items-center gap-1 px-2 py-1.5 @2xl/file-manager:flex-nowrap')
    expect(source).toContain('flex basis-full min-w-24 flex-1 items-center gap-0.5 overflow-x-auto')
    expect(source).toContain('@2xl/file-manager:basis-auto')
  })

  it('路径栏在小面板占满一行并允许内部滚动，避免被相邻按钮压扁', () => {
    expect(source).toContain('basis-full min-w-24')
    expect(source).toContain('overflow-x-auto')
  })
})
