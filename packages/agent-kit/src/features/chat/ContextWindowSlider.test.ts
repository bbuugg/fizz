/** 回归：会话窗口滑块不得低于 20k、不得越过模型上限，并且只在提交时保存。 */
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
    override: null,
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
    const { slider, html } = render({ maximum: 200_000, value: 80_000, override: 80_000 })
    expect(MIN_CONTEXT_WINDOW).toBe(20_000)
    expect(slider?.min).toBe(20)
    expect(slider?.max).toBe(200)
    expect(slider?.value).toEqual([80])
    expect(slider?.thumbProps).toMatchObject({
      'aria-valuetext': '80,000 tokens',
    })
    expect(slider?.thumbProps?.['aria-labelledby']).toBeTruthy()
    expect(slider?.thumbProps?.['aria-describedby']).toBeTruthy()
    expect(html).toContain('最小 20k，模型上限 200k tokens；运行中下一步生效，未运行时下轮生效')
  })

  it('keeps a non-round model cap reachable and restores follow-model behavior at the cap', () => {
    expect(contextWindowSliderPosition(32_000, 32_768)).toBe(32)
    expect(contextWindowSliderPosition(32_768, 32_768)).toBe(33)
    expect(contextWindowAtSliderPosition(33, 32_768)).toBe(32_768)

    const { slider, onChange } = render({ maximum: 32_768, value: 32_000, override: 32_000 })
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
