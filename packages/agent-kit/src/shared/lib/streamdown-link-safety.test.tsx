/** 防回归：Markdown 外链使用宿主弹层，而不是被手机 z-60~90 页面盖住的 Streamdown z-50 浮层。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement } from 'react'
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useMemo: (factory: () => unknown) => factory(),
  useContext: () => null,
  useRef: (value: unknown) => ({ current: value }),
}))
vi.mock('./code-theme', () => ({ useCodeTheme: () => ({ shiki: ['github-light', 'github-dark'] }) }))
vi.mock('@streamdown/code', () => ({ createCodePlugin: () => ({}) }))
import { useStreamdownOptions } from './streamdown'
beforeEach(() => vi.clearAllMocks())
describe('Markdown 外链确认', () => {
  it('为所有共用 Markdown 入口配置宿主确认框，不再落到第三方默认浮层', () => {
    const config = useStreamdownOptions().linkSafety
    expect(config?.enabled).toBe(true)
    expect(config?.renderModal).toBeTypeOf('function')
    const modal = config?.renderModal?.({ url: 'https://example.com', isOpen: true, onClose: vi.fn(), onConfirm: vi.fn() })
    expect(isValidElement(modal)).toBe(true)
  })
})
