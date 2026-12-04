/**
 * 防回归：方向箭头必须贴在提示框对应的外沿，不能压住提示文字。
 * Base UI 只计算箭头的横向或纵向坐标；另一轴需要由各方向的 CSS 类补齐。
 */
import { Children, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useContext: () => false,
  useSyncExternalStore: () => false,
}))

import { TooltipContent } from './tooltip'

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
