/** 防回归：手机长按屏蔽原生选择 / callout，但不误伤触屏笔记本鼠标选字、可选文本区、行内编辑或滚动。 */
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TreeRow } from './FileTreeRow'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

describe('TreeRow 手机长按', () => {
  const props = {
    depth: 0, name: 'example.ts', isDir: false, open: false, active: false,
    onActivate: vi.fn()
  }
  const touch = { onTouchStart: vi.fn(), onTouchEnd: vi.fn(), onTouchMove: vi.fn() }

  it('共享样式只在触屏触发区禁选，且不误伤行内编辑或滚动', () => {
    const css = readFileSync(new URL('../../../../ui/src/touch-menu.css', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
    // 按主指针判断：触屏笔记本不能仅因存在触屏就被禁选。
    expect(css).toMatch(/@media\s*\(pointer:\s*coarse\)/)
    expect(css).not.toMatch(/any-pointer\s*:/)
    // diff 等显式允许选字的触发区必须排除，不能退回整个触发区禁选。
    expect(css).toMatch(/\.touch-menu-trigger:not\(\[data-allow-select\]\)\s*\{[^}]*-webkit-user-select:\s*none;[^}]*user-select:\s*none;[^}]*-webkit-touch-callout:\s*none;/)
    expect(css).not.toMatch(/\.touch-menu-trigger\s*\{[^}]*user-select:\s*none;/)
    expect(css).toMatch(/\.touch-menu-trigger\s+:where\(input,\s*textarea,\s*\[contenteditable\]:not\(\[contenteditable="false"\]\)\)\s*\{[^}]*user-select:\s*text;[^}]*-webkit-touch-callout:\s*default;/)
    expect(css).not.toMatch(/touch-action\s*:/)
  })

  it('独立长按行启用保护；普通行不单独接管原生菜单', () => {
    const mobile = renderToStaticMarkup(createElement(TreeRow, { ...props, touch }))
    const desktop = renderToStaticMarkup(createElement(TreeRow, props))
    expect(mobile).toContain('touch-menu-trigger')
    expect(desktop).not.toContain('touch-menu-trigger')
  })

  it('手机行阻止浏览器菜单，但保留已有右键回调及触摸处理器', () => {
    const onContextMenu = vi.fn()
    const row = TreeRow({ ...props, touch, onContextMenu })
    const event = { preventDefault: vi.fn() }
    row.props.onContextMenu(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(onContextMenu).toHaveBeenCalledWith(event)
    expect(row.props.onTouchStart).toBe(touch.onTouchStart)
    expect(row.props.onTouchMove).toBe(touch.onTouchMove)
  })

  it('没有独立长按处理器时，不提前阻断桌面菜单触发', () => {
    const onContextMenu = vi.fn()
    const row = TreeRow({ ...props, onContextMenu })
    const event = { preventDefault: vi.fn() }
    row.props.onContextMenu(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(onContextMenu).toHaveBeenCalledWith(event)
  })
})
