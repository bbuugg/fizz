/** 防回归：桌面弹层必须避开系统级拖拽标题栏；calc/rem 的 chrome token 不能当成 0。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveCollisionPadding, resolveSelectAlignment, safeAreaInsets } from './safe-area'

function page(values: Record<string, string>, measuredHeight = '42px') {
  const probe = { style: { cssText: '' }, remove: vi.fn() }
  const root = { appendChild: vi.fn() }
  vi.stubGlobal('document', { documentElement: root, createElement: () => probe })
  vi.stubGlobal('window', { getComputedStyle: (element: unknown) => element === root
    ? { getPropertyValue: (name: string) => values[name] ?? '' }
    : { height: measuredHeight } })
  return { probe, root }
}
afterEach(() => vi.unstubAllGlobals())

describe('弹层安全边界', () => {
  it('桌面标题栏参与碰撞计算，调用方较大的留白不会被覆盖', () => {
    page({ '--chrome-top': '42px' })
    expect(resolveCollisionPadding(8)).toEqual({ top: 42, right: 8, bottom: 8, left: 8 })
    expect(resolveCollisionPadding({ top: 60 })).toEqual({ top: 60, right: 0, bottom: 0, left: 0 })
  })
  it('交给浏览器把含 rem 的 calc token 解析为像素，测量节点会清理', () => {
    const { probe } = page({ '--chrome-top': 'calc(36px + 0.375rem)' }, '42px')
    expect(safeAreaInsets().top).toBe(42)
    expect(probe.remove).toHaveBeenCalled()
  })
  it('Select 在安全区或显式碰撞边界存在时禁止绕过普通定位', () => {
    page({ '--chrome-top': '42px' })
    expect(resolveSelectAlignment(true, resolveCollisionPadding())).toBe(false)
    page({ '--safe-area-inset-bottom': '20px' })
    expect(resolveSelectAlignment(true, resolveCollisionPadding())).toBe(false)
    page({})
    expect(resolveSelectAlignment(true, resolveCollisionPadding(8))).toBe(false)
  })
  it('普通网页保留 Select 默认对齐，同时尊重调用方关闭对齐', () => {
    page({})
    expect(resolveSelectAlignment(true, resolveCollisionPadding())).toBe(true)
    expect(resolveSelectAlignment(false, resolveCollisionPadding())).toBe(false)
  })
  it('服务端无 DOM 时不访问浏览器 API', () => {
    vi.stubGlobal('window', undefined)
    vi.stubGlobal('document', undefined)
    expect(resolveCollisionPadding()).toBeUndefined()
  })
  it('手机安全区与 chrome 取大值，不重复叠加；网页不凭空多出留白', () => {
    page({ '--chrome-top': '24px', '--safe-area-inset-top': '30px', '--safe-area-inset-bottom': '20px' })
    expect(safeAreaInsets()).toEqual({ top: 30, right: 0, bottom: 20, left: 0 })
    page({ '--chrome-top': '0px' })
    expect(resolveCollisionPadding()).toBeUndefined()
  })
  it('重复渲染复用缓存，不再插入测量节点；resize 后失效重测', () => {
    const probe = { style: { cssText: '' }, remove: vi.fn() }
    const root = { appendChild: vi.fn() }
    const createElement = vi.fn(() => probe)
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('document', { documentElement: root, createElement })
    vi.stubGlobal('window', {
      getComputedStyle: (element: unknown) => element === root
        ? { getPropertyValue: (name: string) => (name === '--chrome-top' ? 'calc(36px + 0.375rem)' : '') }
        : { height: '42px' },
      addEventListener: (type: string, listener: () => void) => { listeners[type] = listener }
    })
    expect(safeAreaInsets().top).toBe(42)
    expect(resolveCollisionPadding(8)).toEqual({ top: 42, right: 8, bottom: 8, left: 8 })
    expect(safeAreaInsets().top).toBe(42)
    expect(createElement).toHaveBeenCalledTimes(1)
    listeners.resize?.()
    expect(safeAreaInsets().top).toBe(42)
    expect(createElement).toHaveBeenCalledTimes(2)
  })
})
