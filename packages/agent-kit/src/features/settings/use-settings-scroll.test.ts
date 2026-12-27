/** 防回归：设置子页替换内容后可能把共享容器夹回顶部，返回必须恢复离开前的位置。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const hooks = vi.hoisted(() => ({ cursor: 0, refs: [] as Array<{ current: unknown }>, deps: [] as unknown[], effect: undefined as (() => void) | undefined }))
vi.mock('react', () => ({
  useRef: (initial: unknown) => hooks.refs[hooks.cursor++] ?? (hooks.refs[hooks.cursor - 1] = { current: initial }),
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (effect: () => void, deps: unknown[]) => {
    if (deps.some((value, index) => value !== hooks.deps[index])) { hooks.effect = effect; hooks.deps = deps }
  },
}))
import { useSettingsScroll } from './use-settings-scroll'
function commit() { hooks.effect?.() }
function fixture() {
  const viewport = { scrollTop: 0 }
  const render = (page: string | object) => {
    hooks.cursor = 0
    hooks.effect = undefined
    const result = useSettingsScroll(page)
    result.scrollRef.current = viewport as HTMLDivElement
    commit()
    return result
  }
  return { viewport, render }
}
beforeEach(() => { hooks.cursor = 0; hooks.refs = []; hooks.deps = []; hooks.effect = undefined })
describe('设置页面栈滚动恢复', () => {
  it('进入详情从顶部开始，返回列表恢复原位置，而不是详情内容夹出来的零', () => {
    const f = fixture()
    const root = f.render('plugins')
    f.viewport.scrollTop = 840
    root.rememberScroll()
    const detail = f.render({})
    expect(f.viewport.scrollTop).toBe(0)
    f.viewport.scrollTop = 120
    detail.rememberScroll()
    f.viewport.scrollTop = 0 // DOM 内容替换先夹回零，再执行 layout effect。
    f.render('plugins')
    expect(f.viewport.scrollTop).toBe(840)
  })
  it('详情进入分组后逐级返回，分别恢复每一层的位置', () => {
    const f = fixture()
    const detail = {}
    f.render('plugins').rememberScroll()
    const parent = f.render(detail)
    f.viewport.scrollTop = 360
    parent.rememberScroll()
    f.render({}).rememberScroll()
    f.render(detail)
    expect(f.viewport.scrollTop).toBe(360)
  })
  it('同深度重新打开不同或同一个插件都是新页面，不继承上次详情位置', () => {
    const f = fixture()
    f.render('plugins').rememberScroll()
    const detail = f.render({})
    f.viewport.scrollTop = 500
    detail.rememberScroll()
    f.render('plugins').rememberScroll()
    f.render({})
    expect(f.viewport.scrollTop).toBe(0)
  })
  it('普通重渲染不重置滚动，且不同设置分组不串位置', () => {
    const f = fixture()
    const root = f.render('plugins')
    f.viewport.scrollTop = 700
    f.render('plugins')
    expect(f.viewport.scrollTop).toBe(700)
    root.rememberScroll()
    f.render('models')
    expect(f.viewport.scrollTop).toBe(0)
  })
})
