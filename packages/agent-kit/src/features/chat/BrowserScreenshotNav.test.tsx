/** 防回归：缩略图拖动驱动主图，父级切图同步轮播但不打断在途手势，监听在卸载时清理。 */
import { useEffect, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarouselApi } from '@fizz/ui/carousel'
import { BrowserScreenshotNav } from './BrowserScreenshotNav'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useEffect: vi.fn(react.useEffect), useState: vi.fn(react.useState) }
})
vi.mock('motion/react', () => ({ useReducedMotion: () => true }))

const shots = ['data:image/png;base64,one', 'data:image/png;base64,two']
function setup(index = 0) {
  const handlers = new Map<string, () => void>()
  const api = {
    selectedScrollSnap: vi.fn(() => 0),
    scrollTo: vi.fn(),
    on: vi.fn((event: string, callback: () => void) => { handlers.set(event, callback) }),
    off: vi.fn(),
  }
  const onChange = vi.fn()
  vi.mocked(useState).mockImplementationOnce(() => [api as unknown as CarouselApi, vi.fn()])
  renderToStaticMarkup(<BrowserScreenshotNav shots={shots} index={index} title="截图" onChange={onChange} />)
  const effects = vi.mocked(useEffect).mock.calls.filter(([, deps]) => deps?.includes(api))
  return { api, onChange, handlers, effects }
}

beforeEach(() => { vi.clearAllMocks() })

describe('缩略图轮播事件接线', () => {
  it('拖动选中新缩略图后通知主图，卸载移除全部监听', () => {
    const { api, onChange, handlers, effects } = setup()
    const cleanup = effects[0][0]()
    api.selectedScrollSnap.mockReturnValue(1)
    handlers.get('select')!()
    expect(onChange).toHaveBeenCalledExactlyOnceWith(1)
    expect(handlers.has('settle')).toBe(true)
    if (typeof cleanup === 'function') cleanup()
    expect(api.off).toHaveBeenCalledTimes(3)
    for (const [event, callback] of handlers) expect(api.off).toHaveBeenCalledWith(event, callback)
  })

  it('截图列表重建时保留选择，父级切图按减少动画偏好立即跳转', () => {
    const { api, handlers, effects } = setup(1)
    effects[0][0]()
    api.scrollTo.mockClear()
    handlers.get('reInit')!()
    expect(api.scrollTo).toHaveBeenLastCalledWith(1, true)
    effects[1][0]()
    expect(api.scrollTo).toHaveBeenLastCalledWith(1, true)
  })

  it('轮播本身已经选中目标时不重新 scrollTo 打断手势', () => {
    const { api, effects } = setup(0)
    effects[1][0]()
    expect(api.scrollTo).not.toHaveBeenCalled()
  })
})
