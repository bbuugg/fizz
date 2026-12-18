/**
 * 防回归：列表高亮要「从上一行滑过去」而不是每行瞬间换底色。
 *
 * 仓库没有 jsdom，这里在 Node 里用尺寸假件重放：首次落位不许带滑动过渡（否则会从
 * 列表左上角横穿过来）、换行那一拍才开过渡、减少动效时直接落定、高亮行被卸载
 * （虚拟列表滚出窗口）时淡出、浮层入场缩放动画期间先不量。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({
  refIndex: 0,
  refs: [] as Array<{ current: unknown }>,
  effect: null as null | (() => void | (() => void)),
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: (initial: unknown) => {
    const index = hooks.refIndex++
    return (hooks.refs[index] ??= { current: initial })
  },
  useEffect: (effect: () => void | (() => void)) => {
    hooks.effect = effect
  },
}))

import { SlidingHighlight } from './sliding-highlight'

interface Write {
  prop: string
  value: string
  /** 写入那一刻 `transition` 的值：用来断言「这一拍有没有开过渡」 */
  transition: string
}

function makeLayer() {
  const values: Record<string, string> = {}
  const writes: Write[] = []
  const style = {} as Record<string, string>
  for (const prop of ['transition', 'opacity', 'transform', 'width', 'height', 'borderRadius']) {
    Object.defineProperty(style, prop, {
      get: () => values[prop] ?? '',
      set: (value: string) => {
        values[prop] = value
        writes.push({ prop, value, transition: values.transition ?? '' })
      },
    })
  }
  const layer = {
    style,
    get offsetWidth() {
      return 100
    },
  } as unknown as HTMLDivElement
  return { layer, style, writes, values }
}

function makeRow(top: number, radius = '8px', height = 32) {
  return {
    radius,
    getClientRects: () => [{ top }],
    getBoundingClientRect: () => ({ left: 18, top, width: 272, height }),
  } as unknown as HTMLElement & { radius: string }
}

function makeContainer(width = 288) {
  const container = {
    scrollLeft: 0,
    scrollTop: 0,
    offsetWidth: width,
    width,
    active: null as HTMLElement | null,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: container.width, height: 200 }),
    querySelector: () => container.active,
  }
  return container
}

let reducedMotion = false
let frames: Array<() => void> = []
let mutationCallback: (() => void) | null = null
let resizeCallback: (() => void) | null = null
let disconnected = 0

beforeEach(() => {
  hooks.refIndex = 0
  hooks.refs = []
  hooks.effect = null
  reducedMotion = false
  frames = []
  mutationCallback = null
  resizeCallback = null
  disconnected = 0
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: reducedMotion }),
    getComputedStyle: (el: { radius?: string }) => ({ borderRadius: el.radius ?? '0px' }),
  })
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    frames.push(callback)
    return frames.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { mutationCallback = callback }
    observe() {}
    disconnect() { disconnected++ }
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resizeCallback = callback }
    observe() {}
    disconnect() { disconnected++ }
  })
})

function flushFrame() {
  const queued = frames
  frames = []
  for (const callback of queued) callback()
}

/** 挂载高亮层并跑完首次测量 */
function mount(container: ReturnType<typeof makeContainer>) {
  const { layer, writes, values } = makeLayer()
  SlidingHighlight({ containerRef: { current: container as unknown as HTMLElement } })
  hooks.refs[0]!.current = layer
  const cleanup = hooks.effect!()
  flushFrame()
  return { layer, writes, values, cleanup }
}

describe('SlidingHighlight', () => {
  it('首次落位不滑：先无过渡写位置，再开过渡淡入', () => {
    const container = makeContainer()
    container.active = makeRow(52)
    const { writes, values } = mount(container)

    const transformWrites = writes.filter((write) => write.prop === 'transform')
    expect(transformWrites).toHaveLength(1)
    // 写位置那一刻过渡是关的（不会从左上角滑进来）
    expect(transformWrites[0]!.transition).toBe('none')
    // 内容区坐标：行 top 52 - 容器 top 20 = 32；left 18 - 10 = 8
    expect(transformWrites[0]!.value).toBe('translate3d(8px, 32px, 0)')
    expect(values.width).toBe('272px')
    expect(values.height).toBe('32px')
    // 圆角跟着行走
    expect(values.borderRadius).toBe('8px')
    // 最终过渡已打开，淡入生效
    expect(values.opacity).toBe('1')
    expect(values.transition).toContain('transform 200ms')
  })

  it('换行时带过渡滑到新行，不重新关过渡', () => {
    const container = makeContainer()
    container.active = makeRow(52)
    const { writes, values } = mount(container)

    writes.length = 0
    container.active = makeRow(84)
    mutationCallback!()
    flushFrame()

    const transformWrites = writes.filter((write) => write.prop === 'transform')
    expect(transformWrites).toHaveLength(1)
    expect(transformWrites[0]!.transition).toContain('transform 200ms')
    expect(transformWrites[0]!.value).toBe('translate3d(8px, 64px, 0)')
    expect(values.opacity).toBe('1')
  })

  it('滚动只改 scrollTop 不改内容坐标：高亮层不重写位置', () => {
    const container = makeContainer()
    container.active = makeRow(52)
    const { writes } = mount(container)

    writes.length = 0
    container.scrollTop = 40
    // 滚动后行的视口位置随之上移 40，但内容坐标不变
    container.active = makeRow(12)
    resizeCallback!()
    flushFrame()

    expect(writes.filter((write) => write.prop === 'transform')).toHaveLength(0)
  })

  it('减少动效时直接落定，不挂过渡', () => {
    reducedMotion = true
    const container = makeContainer()
    container.active = makeRow(52)
    const { values } = mount(container)
    expect(values.transition).toBe('none')
    expect(values.opacity).toBe('1')
  })

  it('高亮行被虚拟列表卸载后淡出', () => {
    const container = makeContainer()
    container.active = makeRow(52)
    const { values } = mount(container)

    container.active = null
    mutationCallback!()
    flushFrame()
    expect(values.opacity).toBe('0')
  })

  it('浮层入场缩放期间先不量，等动画落定再落位', () => {
    const container = makeContainer(288)
    container.width = 274 // 相当于 zoom-in-95 进行中：rect 是缩放后的值
    container.active = makeRow(52)
    const { layer, writes } = mount(container)

    expect(writes.filter((write) => write.prop === 'transform')).toHaveLength(0)
    expect(layer.style.opacity).toBe('')

    container.width = 288
    flushFrame()
    expect(writes.filter((write) => write.prop === 'transform')).toHaveLength(1)
    expect(layer.style.opacity).toBe('1')
  })

  it('卸载时断开观察器', () => {
    const container = makeContainer()
    container.active = makeRow(52)
    const { cleanup } = mount(container)
    ;(cleanup as () => void)()
    expect(disconnected).toBe(2)
  })
})
