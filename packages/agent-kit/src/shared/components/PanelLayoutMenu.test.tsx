/** 防回归：横 / 竖等分菜单必须绑定单轴布局，不能再误绑固定两列 / 两行；只检查元素与回调，不挂载 DOM。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { PanelLayoutMenu } from './PanelLayoutMenu'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: () => ({ current: null }),
  useState: () => [true, vi.fn()]
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child)
    ? [child, ...elements(child.props.children as ReactNode)] : [])
}

describe('PanelLayoutMenu modes', () => {
  it.each([
    ['横向等分', 'horizontal'],
    ['竖向等分', 'vertical'],
    ['横竖等分', 'auto']
  ])('%s 使用 %s 而不是固定列 / 行数', (label, mode) => {
    const onApply = vi.fn()
    const tree = PanelLayoutMenu({ onApply })
    const button = elements(tree).find(element => element.type === 'button' && element.props['aria-label'] === label)!
    expect(button).toBeDefined()
    ;(button.props.onClick as () => void)()
    expect(onApply).toHaveBeenCalledWith(mode, 'landscape')
  })
})
