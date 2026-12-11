/**
 * 防回归：触屏切换不能改变 Hook 调用顺序；方向箭头必须贴在提示框外沿，不能压住提示文字。
 * Base UI 只计算箭头的横向或纵向坐标；另一轴需要由各方向的 CSS 类补齐。
 */
import { Children, createElement, useContext, useSyncExternalStore, type ReactElement } from 'react'
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useContext: vi.fn(() => false),
  useSyncExternalStore: vi.fn(() => false),
}))

import { TooltipContent, TooltipTrigger } from './tooltip'

beforeEach(() => {
  vi.mocked(useContext).mockReset().mockReturnValue(false)
  vi.mocked(useSyncExternalStore).mockReset().mockReturnValue(false)
})

type ElementWithChildren = ReactElement<{ children?: ReactElement | ReactElement[] }>

function arrowClassName(side: 'top' | 'right' | 'bottom' | 'left'): string {
  const portal = TooltipContent({ side, children: 'label' }) as ElementWithChildren
  const positioner = portal.props.children as ElementWithChildren
  const popup = positioner.props.children as ElementWithChildren
  const arrow = Children.toArray(popup.props.children).at(-1) as
    | ReactElement<{ className?: string }>
    | undefined

  return arrow?.props.className ?? ''
}

describe('TooltipContent arrow', () => {
  it('positions the arrow outside the popup edge for every direction', () => {
    expect(arrowClassName('top')).toContain('data-[side=top]:-bottom-1.25')
    expect(arrowClassName('right')).toContain('data-[side=right]:-left-1.25')
    expect(arrowClassName('bottom')).toContain('data-[side=bottom]:-top-1.25')
    expect(arrowClassName('left')).toContain('data-[side=left]:-right-1.25')
  })
})

describe('Tooltip touch hooks', () => {
  const child = createElement('button', { type: 'button' }, 'action')

  it.each([
    { name: 'Trigger', render: () => TooltipTrigger({ asChild: true, children: child }), contexts: 3 },
    { name: 'Content', render: () => TooltipContent({ children: 'label' }), contexts: 1 },
  ])('$name 在桌面与触屏之间切换时始终读取相同上下文，且顺序不变', ({ render, contexts }) => {
    let previousContexts: unknown[] | undefined
    for (const touch of [false, true, false]) {
      vi.mocked(useContext).mockClear()
      vi.mocked(useSyncExternalStore).mockClear().mockReturnValue(touch)
      render()
      const currentContexts = vi.mocked(useContext).mock.calls.map(([context]) => context)
      expect(currentContexts).toHaveLength(contexts)
      if (previousContexts) expect(currentContexts).toEqual(previousContexts)
      previousContexts = currentContexts
      expect(useSyncExternalStore).toHaveBeenCalledTimes(1)
    }
  })

  it('触屏默认仍直接返回子按钮，不挂提示；非 asChild 时保留原按钮属性', () => {
    vi.mocked(useSyncExternalStore).mockReturnValue(true)
    expect(TooltipTrigger({ asChild: true, children: child })).toBe(child)
    expect(TooltipContent({ children: 'label' })).toBeNull()

    const onClick = vi.fn()
    const trigger = TooltipTrigger({ children: 'action', disabled: true, onClick }) as ReactElement<{
      disabled?: boolean
      onClick?: unknown
    }>
    expect(trigger.type).toBe('button')
    expect(trigger.props.disabled).toBe(true)
    expect(trigger.props.onClick).toBe(onClick)
  })

  it.each([
    { touch: false, allowTouch: false },
    { touch: true, allowTouch: true },
  ])('桌面或显式 allowTouch 仍使用原有 Tooltip：%j', ({ touch, allowTouch }) => {
    vi.mocked(useSyncExternalStore).mockReturnValue(touch)
    vi.mocked(useContext).mockReturnValue(allowTouch)
    const trigger = TooltipTrigger({ asChild: true, children: child }) as ReactElement
    const content = TooltipContent({ children: 'label' }) as ReactElement
    expect(trigger.type).toBe(TooltipPrimitive.Trigger)
    expect(content.type).toBe(TooltipPrimitive.Portal)
  })
})
