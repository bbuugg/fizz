/** 回归：窗口滑块保持范围与提交语义，移除说明和恢复按钮后仍可拖到模型上限。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Slider } from '@fizz/ui/slider'
import {
  ContextWindowSlider,
  MIN_CONTEXT_WINDOW,
  contextWindowAtSliderPosition,
  contextWindowSliderPosition,
} from './ContextWindowSlider'

type SliderProps = ComponentProps<typeof Slider>

const mocks = vi.hoisted(() => ({ slider: null as SliderProps | null }))

vi.mock('@fizz/ui/slider', () => ({
  Slider: (props: SliderProps) => {
    mocks.slider = props
    return createElement('span', { role: 'slider', ...props.thumbProps })
  },
}))

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (message: string, values?: Record<string, unknown>) =>
    message.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? `{${key}}`)),
}))

function render(props: Partial<ComponentProps<typeof ContextWindowSlider>> = {}) {
  mocks.slider = null
  const onChange = vi.fn()
  const html = renderToStaticMarkup(createElement(ContextWindowSlider, {
    maximum: 200_000,
    value: 200_000,
    onChange,
    ...props,
  }))
  return { html, onChange, slider: mocks.slider as SliderProps | null }
}

beforeEach(() => {
  mocks.slider = null
})

describe('ContextWindowSlider', () => {
  it('limits the slider to a 20k minimum and the selected model maximum', () => {
    const { slider, html } = render({ maximum: 200_000, value: 80_000 })
    expect(MIN_CONTEXT_WINDOW).toBe(20_000)
    expect(slider?.min).toBe(20)
    expect(slider?.max).toBe(200)
    expect(slider?.value).toEqual([80])
    expect(slider?.thumbProps).toMatchObject({
      'aria-valuetext': '80,000 tokens',
    })
    expect(slider?.thumbProps?.['aria-labelledby']).toBeTruthy()
    expect(slider?.thumbProps?.['aria-describedby']).toBeUndefined()
    expect(html).not.toContain('运行中下一步生效')
    expect(html).not.toContain('恢复模型上限')
    expect(html).toContain('本会话上下文窗口')
    expect(html).toContain('80,000 tokens')
  })

  it('keeps a non-round model cap reachable and restores follow-model behavior at the cap', () => {
    expect(contextWindowSliderPosition(32_000, 32_768)).toBe(32)
    expect(contextWindowSliderPosition(32_768, 32_768)).toBe(33)
    expect(contextWindowAtSliderPosition(33, 32_768)).toBe(32_768)

    const { slider, onChange } = render({ maximum: 32_768, value: 32_000 })
    slider?.onValueCommitted?.([33])
    expect(onChange).toHaveBeenCalledWith(null)
    slider?.onValueCommitted?.([25])
    expect(onChange).toHaveBeenLastCalledWith(25_000)
  })

  it('explains when the model cap is below the minimum instead of exposing an invalid slider', () => {
    const { html, slider } = render({ maximum: 16_000, value: 16_000 })
    expect(slider).toBeNull()
    expect(html).toContain('模型上限 16,000 tokens，低于最小可调窗口 20,000')
  })

  it('shows a fixed note rather than constructing a zero-width slider at exactly 20k', () => {
    const { html, slider } = render({ maximum: MIN_CONTEXT_WINDOW, value: MIN_CONTEXT_WINDOW })
    expect(slider).toBeNull()
    expect(html).toContain('模型上限 20,000 tokens，已达到最小可调窗口')
  })
})
