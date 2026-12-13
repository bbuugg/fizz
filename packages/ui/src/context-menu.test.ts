/** 防回归：触屏长按菜单不能同时触发原生文字选择；限制只落在触发器上，行内编辑仍可选字。 */
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuTrigger } from './context-menu'
import source from './context-menu.tsx?raw'
import viewerSource from './image-viewer.tsx?raw'

describe('ContextMenuTrigger 触屏长按', () => {
  it.each([false, true])('asChild=%s 时合并触屏保护与调用方样式，不阻止触摸滚动', (asChild) => {
    const onPointerDown = vi.fn()
    const trigger = ContextMenuTrigger({
      asChild,
      className: 'custom-trigger',
      onPointerDown,
      children: asChild ? createElement('div', { className: 'custom-row' }, '会话') : '会话'
    }) as ReactElement<{ className: string; onPointerDown: unknown; onTouchStart?: unknown }>
    expect(trigger.props.className.split(' ')).toContain('touch-menu-trigger')
    expect(trigger.props.className).toContain('custom-trigger')
    expect(trigger.props.onPointerDown).toBe(onPointerDown)
    expect(trigger.props.onTouchStart).toBeUndefined()

    const html = renderToStaticMarkup(createElement(ContextMenu, {}, trigger))
    expect(html).toContain('touch-menu-trigger')
    if (asChild) expect(html).toContain('custom-row')
  })

})

/**
 * 防回归：右键菜单必须盖得过图片查看器的全屏浮层。
 *
 * 浮层 portal 到 body、z-[100]；共享 ContextMenu 的 Positioner/Popup 都是 z-50，
 * 同在 body 层叠上下文里 z-50 < z-[100]，菜单被黑底盖住 —— 用户右键图片看不到
 * 「复制图片 / 下载 / 关闭」。修法是给 ContextMenuContent 的 **Positioner** 层留一个
 * 可覆盖的口子（className 走 cn，能盖掉默认 z-50），图片查看器传高于浮层的值。
 * 普通 `className` 只到 Popup、改不到父 Positioner，所以必须单独开口子。
 *
 * 本仓没有 jsdom，沿用 image-viewer.test.ts 的静态源码约束，不当成像素验证。
 */
describe('右键菜单盖过图片查看器浮层', () => {
  it('ContextMenuContent 允许调用方抬高 Positioner 层', () => {
    expect(source).toMatch(/positionerClassName/)
    expect(source).toMatch(/cn\(\s*"isolate z-50 outline-none",\s*positionerClassName\s*\)/)
  })

  it('图片查看器把右键菜单层级抬到浮层之上', () => {
    const overlayZ = viewerSource.match(/fixed inset-0 z-\[(\d+)\]/)?.[1]
    const menuZ = viewerSource.match(/positionerClassName="z-\[(\d+)\]"/)?.[1]
    expect(overlayZ).toBeDefined()
    expect(menuZ).toBeDefined()
    expect(Number(menuZ)).toBeGreaterThan(Number(overlayZ))
  })
})
