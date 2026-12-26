/**
 * 防回归：Dialog / AlertDialog 关闭时不能「闪一下」。
 *
 * 两个条件同时成立才会看见：
 * 1. 退场 keyframes 播完、Base UI 还没来得及卸载节点（关闭时内容变了 → 高度过渡把节点多留
 *    几帧，见 `height-transition.ts`）；
 * 2. tw-animate 的 `animate-out` 默认 `animation-fill-mode: none`，动画一结束透明度弹回 1。
 *
 * 于是面板「淡出 → 又整个亮着弹一下 → 才消失」，看起来像关了又开、又关。给遮罩与内容都补
 * `data-closed:fill-mode-forwards`，退场停在末帧（与 `popover.tsx` 同一条）。
 * 这里只搭元素树、不渲染（仓库没有 jsdom），断言拿到的 className 带这个类，
 * 且两种弹窗都把高度保护 callback 交给 Popup（不能只改了 hook 却漏接 AlertDialog）。
 */
import { Children, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: () => ({ current: null })
}))
// 量高度 / 玻璃外壳都只跟 DOM 打交道，搭元素树时用不到
vi.mock('./height-transition', () => ({ useHeightTransition: vi.fn(() => () => {}) }))
vi.mock('./liquid-glass', () => ({
  useGlassPanel: () => ({ className: '', handlers: {}, edge: null })
}))

import { DialogContent, DialogOverlay } from './dialog'
import { AlertDialogContent, AlertDialogOverlay } from './alert-dialog'
import { useHeightTransition } from './height-transition'

type PortalElement = ReactElement<{ children: ReactElement[] }>
type WithClassName = ReactElement<{ className?: string }>
type WithForceRender = ReactElement<{ forceRender?: boolean }>

/** 内容层里最外那颗（Popup）的 className：Portal 的第二个孩子 */
function popupClassName(content: PortalElement): string {
  const popup = Children.toArray(content.props.children)[1] as WithClassName
  return popup.props.className ?? ''
}

function expectExitKeepsLastFrame(overlayClass: string, contentClass: string): void {
  expect(overlayClass).toContain('data-closed:animate-out')
  expect(overlayClass).toContain('data-closed:fill-mode-forwards')
  expect(contentClass).toContain('data-closed:animate-out')
  expect(contentClass).toContain('data-closed:fill-mode-forwards')
}

function expectHeightProtection(content: PortalElement): void {
  const popup = Children.toArray(content.props.children)[1] as ReactElement<{ ref?: unknown }>
  expect(popup.props.ref).toBe(vi.mocked(useHeightTransition).mock.results.at(-1)?.value)
  expect(popup.props.ref).toBeTypeOf('function')
}

// 长文本不能把居中弹窗的两端撑出视口；自带滚动区的弹窗仍可覆盖默认策略。
describe('弹窗视口约束', () => {
  it('默认限制高度，内容过长可以在弹窗内滚动', () => {
    for (const popup of [DialogContent({}), AlertDialogContent({})]) {
      const classes = popupClassName(popup as PortalElement).split(' ')
      expect(classes).toContain('max-h-[calc(100dvh-2rem)]')
      expect(classes).toContain('overflow-y-auto')
      expect(classes).toContain('grid-cols-1')
    }
  })
  it('保留调用方自己的高度与滚动布局', () => {
    const classes = popupClassName(DialogContent({ className: 'flex max-h-[85dvh] overflow-hidden' }) as PortalElement)
    expect(classes).not.toContain('max-h-[calc(100dvh-2rem)]')
    expect(classes).not.toContain('overflow-y-auto')
  })
})

describe('DialogContent', () => {
  it('内容接上统一高度保护', () => {
    expectHeightProtection(DialogContent({}) as PortalElement)
  })
  it('遮罩与内容都停在退场末帧', () => {
    const overlay = (DialogOverlay({}) as WithClassName).props.className ?? ''
    const content = popupClassName(DialogContent({}) as PortalElement)
    expectExitKeepsLastFrame(overlay, content)
  })
  it('嵌套 Dialog 也强制渲染自己的遮罩', () => {
    expect((DialogOverlay({}) as WithForceRender).props.forceRender).toBe(true)
  })
})

describe('AlertDialogContent', () => {
  it('内容接上统一高度保护', () => {
    expectHeightProtection(AlertDialogContent({}) as PortalElement)
  })
  it('遮罩与内容都停在退场末帧', () => {
    const overlay = (AlertDialogOverlay({}) as WithClassName).props.className ?? ''
    const content = popupClassName(AlertDialogContent({}) as PortalElement)
    expectExitKeepsLastFrame(overlay, content)
  })
  it('嵌套确认框也强制渲染自己的遮罩', () => {
    expect((AlertDialogOverlay({}) as WithForceRender).props.forceRender).toBe(true)
  })
})
