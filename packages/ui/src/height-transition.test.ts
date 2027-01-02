/**
 * 防回归：Portal 首次切页必须有高度动画；保存清空内容、Base UI 独立关闭时，退场高度不能塌缩。
 * 输入卡片还要覆盖子组件独立撑高 / 收起、持续输入不重启动画。
 * 在 Node 中捕获 ref / effect 回调，用尺寸假件重放挂载时序，不引入 DOM 测试环境。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHeightTransition } from './height-transition'

const hooks = vi.hoisted(() => ({
  index: 0,
  refs: [] as Array<{ current: unknown }>,
  layout: null as (() => void) | null,
}))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: (initial: unknown) => {
    const index = hooks.index++
    return hooks.refs[index] ??= { current: initial }
  },
  useCallback: (callback: unknown) => callback,
  useLayoutEffect: (effect: () => void) => { hooks.layout = effect },
  useEffect: () => {},
}))

function panel(initialHeight: number, attributes: string[] = []) {
  let naturalHeight = initialHeight
  let height = ''
  let hidden = false
  const writes: string[] = []
  const style = {
    get height() { return height },
    set height(value: string) { height = value; writes.push(value) },
    transition: '',
    overflow: '',
  }
  const node = {
    style,
    get offsetHeight() { return hidden ? 0 : (height ? Number.parseFloat(height) : naturalHeight) },
    getBoundingClientRect: () => ({ height: hidden ? 0 : (height ? Number.parseFloat(height) : naturalHeight) }),
    getClientRects: () => (hidden ? [] : [{}]) as unknown as DOMRectList,
    hasAttribute: (name: string) => attributes.includes(name),
  } as unknown as HTMLDivElement
  return {
    node,
    style,
    writes,
    resize: (value: number) => { naturalHeight = value },
    /** 模拟标签页被 `hidden`（display:none） */
    hide: () => { hidden = true },
    show: () => { hidden = false },
    /** 进入关场（Base UI 关闭浮层时挂 `data-closed`） */
    close: () => { attributes.push('data-closed') },
    reopen: () => { attributes.splice(0, attributes.length) },
  }
}

function owner(contentRef?: { current: HTMLDivElement | null }) {
  const ref = { current: null as HTMLDivElement | null }
  function useHeightTransitionHarness() {
    hooks.index = 0
    const attach = useHeightTransition(ref, 160, contentRef)
    return {
      attach,
      commit: () => hooks.layout!(),
    }
  }
  return { render: useHeightTransitionHarness }
}

let reducedMotion = false
let mutationCallbacks: Array<() => void> = []
let resizeCallbacks: Array<() => void> = []
beforeEach(() => {
  hooks.index = 0
  hooks.refs = []
  hooks.layout = null
  reducedMotion = false
  mutationCallbacks = []
  resizeCallbacks = []
  vi.useFakeTimers()
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    matchMedia: () => ({ matches: reducedMotion }),
  })
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { mutationCallbacks.push(callback) }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resizeCallbacks.push(callback) }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('浮层高度过渡', () => {
  it('Portal 晚于外层 effect 挂载，第一次切页仍从一级高度过渡到二级高度', () => {
    const host = owner()
    const first = host.render()
    first.commit() // 外层已提交，但 Portal 的节点还没挂载。
    const element = panel(120)
    first.attach(element.node) // Portal 自己更新，外层不重新渲染。
    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')

    element.resize(320)
    host.render().commit()

    expect(element.writes.slice(-2)).toEqual(['120px', '320px'])
    expect(element.style.transition).toContain('height 160ms')
    vi.runAllTimers()
    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')
  })

  it('高度过渡期间临时裁切溢出，避免由低变高时闪出内部滚动条', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    element.style.overflow = 'auto'
    first.attach(element.node)
    first.commit()

    element.resize(320)
    host.render().commit()
    expect(element.style.overflow).toBe('clip')

    vi.runAllTimers()
    expect(element.style.overflow).toBe('auto')
    expect(element.style.height).toBe('')
  })

  it('高度过渡中关闭再重开时，恢复的是原始 overflow 而不是裁切值', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    element.style.overflow = 'auto'
    first.attach(element.node)
    first.commit()

    element.resize(320)
    host.render().commit()
    expect(element.style.overflow).toBe('clip')

    element.close()
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.overflow).toBe('clip')

    element.reopen()
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.overflow).toBe('auto')
    expect(element.style.height).toBe('')
  })

  it('同步挂载也不播放入场高度动画，后续内容变化才过渡', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()
    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')

    element.resize(240)
    host.render().commit()
    expect(element.writes.slice(-2)).toEqual(['120px', '240px'])
  })

  it('关闭后重新打开重置基准，首次切页不沿用上一次面板的高度', () => {
    const host = owner()
    const first = host.render()
    first.commit()
    const previous = panel(120)
    first.attach(previous.node)
    previous.resize(320)
    host.render().commit()
    expect(vi.getTimerCount()).toBe(1)
    first.attach(null)
    expect(vi.getTimerCount()).toBe(0)

    const reopened = panel(100)
    first.attach(reopened.node)
    expect(reopened.style.height).toBe('')
    reopened.resize(220)
    host.render().commit()
    expect(reopened.writes.slice(-2)).toEqual(['100px', '220px'])
  })

  it('用户开启减少动态效果时直接落定', () => {
    reducedMotion = true
    const host = owner()
    const first = host.render()
    first.commit()
    const element = panel(120)
    first.attach(element.node)
    element.resize(320)
    host.render().commit()
    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })

  /*
   * 关场里不能再补高度过渡：Base UI 卸载浮层前要等这个元素上的**所有**动画结束
   * （`getAnimations()` 也含 CSS 过渡），多留的这几帧会让退场 keyframes 播完并弹回
   * 不透明（`animate-out` 默认 `fill-mode: none`）—— 表现就是「关掉 → 又弹开 → 才消失」。
   * 用户报的是「新建工作区」弹窗（底部多一条「这个工作区不是 git 仓库」的提示）。
   */
  it('关场里内容变了仍保留关闭前高度，不起高度过渡', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()

    element.close()
    element.resize(240)
    host.render().commit()

    expect(element.style.height).toBe('120px')
    expect(element.style.transition).toBe('none')
    expect(element.style.overflow).toBe('clip')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('关场里把还在跑的高度过渡也停掉，让节点准时卸载', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()

    element.resize(320)
    host.render().commit()
    expect(vi.getTimerCount()).toBe(1)

    element.close()
    host.render().commit()

    expect(element.style.height).toBe('320px')
    expect(element.style.transition).toBe('none')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('关闭途中取高度过渡的当前尺寸，但不把退场缩放乘进布局高度', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()
    element.resize(320)
    host.render().commit()
    // 假定高度过渡走到 200px，同时 zoom-out 把视觉矩形缩到 190px。
    element.style.height = '200px'
    element.node.getBoundingClientRect = () => ({ height: 190 }) as DOMRect
    element.close()
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.height).toBe('200px')
    vi.runAllTimers()
    expect(element.style.height).toBe('200px')
  })

  it('减少动态效果时关闭也锁高度，不因禁用高度动画而塌缩', () => {
    reducedMotion = true
    const host = owner()
    const first = host.render()
    const element = panel(240)
    first.attach(element.node)
    first.commit()
    element.close()
    element.resize(80)
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.height).toBe('240px')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('Base UI 自己关闭、外层不重渲染时，也锁住旧高度直到卸载', () => {
    const host = owner()
    const first = host.render()
    const element = panel(240)
    first.attach(element.node)
    first.commit()

    element.close()
    element.resize(80)
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.height).toBe('240px')
    element.resize(400)
    host.render().commit()
    vi.runAllTimers()
    expect(element.style.height).toBe('240px')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('子组件独立改变高度后，关闭基准也跟着更新', () => {
    const host = owner()
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()
    element.resize(280)
    resizeCallbacks.forEach((callback) => callback())
    vi.runAllTimers()

    element.close()
    element.resize(80)
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.height).toBe('280px')
  })

  it('退场未结束就重新打开时，解锁高度和裁切，不从旧表单高度过渡', () => {
    const host = owner()
    const first = host.render()
    const element = panel(240)
    element.style.overflow = 'auto'
    first.attach(element.node)
    first.commit()
    element.close()
    element.resize(80)
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.height).toBe('240px')

    element.reopen()
    mutationCallbacks.forEach((callback) => callback())
    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')
    expect(element.style.overflow).toBe('auto')
    expect(vi.getTimerCount()).toBe(0)
    element.resize(160)
    host.render().commit()
    expect(element.writes.slice(-2)).toEqual(['80px', '160px'])
  })
})

describe('输入卡片的内容高度过渡', () => {
  it('正文或语音子组件独立增高时，不等外壳重渲染就过渡', () => {
    const content = panel(120)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()

    content.resize(184)
    element.resize(184)
    resizeCallbacks.forEach((callback) => callback())

    expect(element.writes.slice(-2)).toEqual(['120px', '184px'])
    expect(element.style.transition).toContain('height 160ms')
    vi.runAllTimers()
    expect(element.style.height).toBe('')
  })

  it('关麦或删空正文后，从当前高度平滑收起并恢复自然高度', () => {
    const content = panel(184)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(184)
    first.attach(element.node)
    first.commit()

    content.resize(120)
    element.resize(120)
    resizeCallbacks.forEach((callback) => callback())

    expect(element.writes.slice(-2)).toEqual(['184px', '120px'])
    vi.runAllTimers()
    expect(element.style.height).toBe('')
  })

  it('内容高度没变的输入与外壳重渲染，不会重启正在进行的过渡', () => {
    const content = panel(120)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()
    content.resize(184)
    element.resize(184)
    resizeCallbacks.forEach((callback) => callback())
    const writes = [...element.writes]

    host.render().commit()
    resizeCallbacks.forEach((callback) => callback())

    expect(element.writes).toEqual(writes)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('展开中临时文字继续增高时，从当前可见高度接上，不跳回旧目标', () => {
    const content = panel(120)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()
    content.resize(184)
    element.resize(184)
    resizeCallbacks.forEach((callback) => callback())
    // 模拟过渡走到 148px，此时又多出一行临时识别文字。
    element.style.height = '148px'
    content.resize(200)
    element.resize(200)
    resizeCallbacks.forEach((callback) => callback())

    expect(element.writes.slice(-2)).toEqual(['148px', '200px'])
    expect(vi.getTimerCount()).toBe(1)
    vi.runAllTimers()
    expect(element.style.height).toBe('')
  })

  it('减少动态效果时，子组件引起的高度变化直接落定', () => {
    reducedMotion = true
    const content = panel(120)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()
    content.resize(184)
    element.resize(184)
    resizeCallbacks.forEach((callback) => callback())

    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('切走隐藏标签页（display:none）不播放收起动画，切回来直接落定', () => {
    const content = panel(120)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(120)
    first.attach(element.node)
    first.commit()

    // 切到别的会话：标签页变 display:none，内容层量到 0。
    element.hide()
    content.resize(0)
    resizeCallbacks.forEach((callback) => callback())
    expect(element.writes).not.toContain('0px')
    expect(element.style.height).toBe('')
    expect(element.style.transition).toBe('')

    // 切回来，且另一条会话的草稿高度不同：直接落定，不补高度过渡。
    element.show()
    content.resize(184)
    element.resize(184)
    resizeCallbacks.forEach((callback) => callback())
    expect(element.writes.filter(Boolean)).toEqual([])
    expect(element.style.transition).toBe('')
  })

  it('标签页挂载时就在隐藏状态，第一次切过去也不从 0 过渡', () => {
    const content = panel(120)
    const host = owner({ current: content.node })
    const first = host.render()
    const element = panel(120)
    element.hide()
    content.hide()
    first.attach(element.node)
    first.commit()

    // 第一次切到这颗标签：元素从 display:none 变成可见。
    element.show()
    content.show()
    resizeCallbacks.forEach((callback) => callback())
    expect(element.writes.filter(Boolean)).toEqual([])
    expect(element.style.transition).toBe('')
  })
})
