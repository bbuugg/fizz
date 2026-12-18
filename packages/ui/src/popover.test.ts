/**
 * 防回归：浮层退场动画结束、Base UI 卸载节点之前，面板不能「弹回不透明」闪一下。
 *
 * tw-animate 的 `animate-out` 默认 `animation-fill-mode: none`：动画一结束，透明度就弹回
 * 基础值 1。关闭时若还有别的动画（选择器清搜索词触发的高度过渡）把节点多留两帧，
 * 用户就会看到面板「淡出 → 又亮一下 → 消失」——新会话页的模型 / 工作区选择器上出现过。
 * 这里断言渲染期拿到的 popup className 带 `data-closed:fill-mode-forwards`。
 */
import type { ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useContext: () => null,
}))
vi.mock('./liquid-glass', () => ({
  useGlassPanel: () => ({ className: '', handlers: {}, edge: null }),
}))

import { PopoverContent } from './popover'

type PortalElement = ReactElement<{
  children: ReactElement<{
    positionMethod?: string
    children: ReactElement<{ className?: string }>
  }>
}>

function popupClassName(): string {
  const portal = PopoverContent({}) as PortalElement
  return portal.props.children.props.children.props.className ?? ''
}

function positionerPositionMethod(): string | undefined {
  const portal = PopoverContent({}) as PortalElement
  return portal.props.children.props.positionMethod
}

describe('PopoverContent', () => {
  it('退场动画带 fill-mode-forwards，避免卸载前弹回不透明闪一下', () => {
    const className = popupClassName()
    expect(className).toContain('data-closed:animate-out')
    expect(className).toContain('data-closed:fill-mode-forwards')
  })

  it('默认 fixed 定位，避免滚动列表时弹层把文档撑出滚动条', () => {
    expect(positionerPositionMethod()).toBe('fixed')
  })
})
