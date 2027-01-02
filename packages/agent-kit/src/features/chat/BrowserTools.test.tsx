/** 防回归：共享状态更新不卸载设备设置草稿，预设/拖动可编辑；只在应用时提交 patch，失败保留草稿。无 DOM 渲染。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserDisplay, BrowserResult } from '@fizz/workspace/browser-types'
import { Slider } from '@fizz/ui/slider'
import { NumberField } from '@fizz/ui/number-field'
import { DisplayMenu, DisplayTools } from './BrowserTools'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.index++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (value: unknown) => {
      hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value
    }]
  }
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (key: string) => key }))
vi.mock('@fizz/agent-kit/shared/lib/stores/agent-store', () => ({ useAgentStore: { getState: () => ({ getApi: () => null }) } }))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child)
    ? [child, ...elements(child.props.children as ReactNode)] : [])
}
const base: BrowserDisplay = { width: 1920, height: 1080, mode: 'desktop', touch: false, dpr: 1,
  quality: 70, fps: 30, idleMinutes: 0, scheme: null, systemScheme: 'light' }
beforeEach(() => { hooks.index = 0; hooks.values = [] })

describe('DisplayTools 草稿', () => {
  function fixture() {
    const request = vi.fn(async (): Promise<BrowserResult> => ({ display: base }))
    const applied = vi.fn()
    let latest = base
    const tree = (display = latest) => {
      latest = display
      hooks.index = 0
      return DisplayTools({ display, request, onApplied: applied })
    }
    const find = (predicate: (element: Element) => boolean) => elements(tree()).find(predicate)!
    const submit = () => { tree().props.onSubmit({ preventDefault: vi.fn() } as never) }
    return { request, applied, tree, find, submit }
  }
  it('选中 iPhone SE 后，另一端状态推来仍保留尺寸与滑块，再应用一次提交', async () => {
    const f = fixture()
    const preset = f.find(element => element.props.children === 'iPhone SE')
    ;(preset.props.onClick as () => void)()
    f.tree({ ...base, systemScheme: 'dark', fps: 15 })
    const width = f.find(element => element.type === NumberField && element.props['aria-label'] === '宽度')
    expect(width.props.value).toBe(375)
    const slider = f.find(element => element.type === Slider)
    expect(slider.props.value).toEqual([375])
    ;(slider.props.onValueChange as (value: number[]) => void)([420])
    f.tree({ ...base, systemScheme: 'light', quality: 90, fps: 15 })
    expect(f.find(element => element.type === Slider).props.value).toEqual([420])
    expect(f.request).not.toHaveBeenCalled()
    f.submit()
    await Promise.resolve()
    expect(f.request).toHaveBeenCalledOnce()
    expect(f.request).toHaveBeenCalledWith({ op: 'display', display: { width: 420, height: 667, dpr: 2, mode: 'mobile', touch: true } })
    expect(f.applied).toHaveBeenCalledOnce()
  })
  it('应用失败不关弹窗、不丢草稿；等待期间不能重复提交', async () => {
    const f = fixture()
    ;(f.find(element => element.type === Slider).props.onValueChange as (value: number[]) => void)([800])
    let finish!: (result: BrowserResult) => void
    f.request.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    f.submit()
    f.submit()
    expect(f.request).toHaveBeenCalledOnce()
    finish({})
    await Promise.resolve()
    await Promise.resolve()
    expect(f.applied).not.toHaveBeenCalled()
    expect(f.find(element => element.type === Slider).props.value).toEqual([800])
  })
  it('DisplayMenu 不再用服务器 display 值当作组件 key', () => {
    hooks.values = [true]
    const tree = DisplayMenu({ display: base, request: vi.fn(async () => ({})) })
    const tools = elements(tree).find(element => element.type === DisplayTools)!
    expect(tools).toBeDefined()
    hooks.index = 0
    const updated = DisplayMenu({ display: { ...base, width: 375, systemScheme: 'dark' }, request: vi.fn(async () => ({})) })
    expect(elements(updated).find(element => element.type === DisplayTools)!.key).toBe(tools.key)
  })
})
