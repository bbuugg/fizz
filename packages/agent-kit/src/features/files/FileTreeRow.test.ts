/** 防回归：手机文件树的独立长按菜单也要屏蔽原生选择 / callout，且不吞桌面右键或触摸滚动。 */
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
    expect(css).toMatch(/@media\s*\(any-pointer:\s*coarse\)/)
    expect(css).toMatch(/\.touch-menu-trigger\s*\{[^}]*-webkit-user-select:\s*none;[^}]*user-select:\s*none;[^}]*-webkit-touch-callout:\s*none;/)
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
