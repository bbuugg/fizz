/**
 * 防止抽屉动画回归：Base UI 的 `data-starting-style` 在一次 rAF 内被撤掉时会被浏览器跳过进场过渡，
 * 而抽屉叠抽屉或挂载即 `<Drawer open>` 最容易撞上。WAAPI 驱动必须保证：
 * 1. 挂载即 open 也立即从底部高度开始播进场；
 * 2. 退场动画以 fill: 'both' 保持终点（在 `getAnimations()` 里等 `finished` 期间不回弹）；
 * 3. 退场途中重开取消退场、从当前位置回升，不重播整块屏高；
 * 4. 手指滑动（`data-swiping` / `touchstart`）接管位移时取消进场，松手后不重演进场。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachOverlayMotion, attachPopupMotion } from './drawer-motion'

interface FakeAnimation {
  keyframes: Record<string, unknown>[]
  options: KeyframeAnimationOptions
  finished: Promise<void>
  cancel: ReturnType<typeof vi.fn>
  finish: () => void
}

class FakeObserver {
  static instances: FakeObserver[] = []
  callback: MutationCallback
  disconnect = vi.fn()
  constructor(cb: MutationCallback) {
    this.callback = cb
    FakeObserver.instances.push(this)
  }
  observe(): void {}
  takeRecords(): MutationRecord[] {
    return []
  }
  trigger(): void {
    this.callback([], this as unknown as MutationObserver)
  }
}

function createFakeElement(attrs: string[], transform = 'matrix(1, 0, 0, 1, 0, 240)') {
  const attrSet = new Set(attrs)
  const animations: FakeAnimation[] = []
  const listeners = new Map<string, EventListener[]>()
  const el = {
    offsetHeight: 300,
    hasAttribute: (name: string) => attrSet.has(name),
    setAttribute: (name: string, value = '') => {
      attrSet.add(name)
    },
    removeAttribute: (name: string) => {
      attrSet.delete(name)
    },
    addEventListener: (type: string, fn: EventListener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn])
    },
    removeEventListener: (type: string, fn: EventListener) => {
      listeners.set(type, (listeners.get(type) ?? []).filter(item => item !== fn))
    },
    dispatch: (type: string) => {
      for (const fn of listeners.get(type) ?? []) fn({ type } as unknown as Event)
    },
    getAnimations: () => animations,
    animate: vi.fn((keyframes: Record<string, unknown>[], options: KeyframeAnimationOptions) => {
      let resolve!: () => void
      const finished = new Promise<void>(r => { resolve = r })
      const item: FakeAnimation = {
        keyframes,
        options,
        finished,
        cancel: vi.fn(),
        finish: () => resolve(),
      }
      animations.push(item)
      return item
    }),
  }
  return { el: el as unknown as HTMLElement, raw: el, animations, attrSet, listeners }
}

describe('drawer WAAPI motion', () => {
  beforeEach(() => {
    FakeObserver.instances = []
    vi.stubGlobal('MutationObserver', FakeObserver)
    vi.stubGlobal('getComputedStyle', vi.fn(() => ({
      transform: 'matrix(1, 0, 0, 1, 0, 180)',
      opacity: '1',
      getPropertyValue: (key: string) => (key === '--drawer-swipe-strength' ? '0.5' : ''),
    })))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('挂载即 open（无 starting-style）也从底部高度播进场', () => {
    const { el, animations } = createFakeElement(['data-open'])
    const cleanup = attachPopupMotion(el)
    expect(animations).toHaveLength(1)
    expect(animations[0].keyframes).toEqual([
      { transform: 'translateY(300px)' },
      { transform: 'translateY(0px)' },
    ])
    expect(animations[0].options).toMatchObject({ duration: 420, fill: 'both' })
    cleanup()
    expect(animations[0].cancel).toHaveBeenCalled()
  })

  it('关闭进入 ending 时播退场并按 swipe strength 计算时长，途中重开取消退场', async () => {
    const { el, raw, animations, attrSet } = createFakeElement(['data-open'])
    const cleanup = attachPopupMotion(el)
    animations[0].finish()
    await Promise.resolve()

    attrSet.delete('data-open')
    raw.removeAttribute('data-open')
    attrSet.add('data-closed')
    FakeObserver.instances[0].trigger()

    expect(animations).toHaveLength(2)
    // 当前 transform 是 180px（由 getComputedStyle mock 提供），不是整块屏高
    expect(animations[1].keyframes[0]).toEqual({ transform: 'translateY(180px)' })
    expect(animations[1].keyframes[1]).toEqual({ transform: 'translateY(300px)' })
    expect(animations[1].options).toMatchObject({ duration: 190, fill: 'both' })

    // 退场未完成时重开
    attrSet.delete('data-closed')
    raw.removeAttribute('data-closed')
    attrSet.add('data-open')
    FakeObserver.instances[0].trigger()
    expect(animations[1].cancel).toHaveBeenCalled()
    expect(animations[2].keyframes[0]).toEqual({ transform: 'translateY(180px)' })
    cleanup()
  })

  it('滑动手势接管时不重演进场，touchstart 中断进行中的进场', () => {
    const { el, raw, animations, attrSet } = createFakeElement(['data-open', 'data-starting-style'])
    const cleanup = attachPopupMotion(el)
    expect(animations).toHaveLength(1)

    // 手指开始滑动：取消进场
    attrSet.add('data-swiping')
    FakeObserver.instances[0].trigger()
    expect(animations[0].cancel).toHaveBeenCalled()

    // 松手未触发关闭：不重播进场
    raw.removeAttribute('data-swiping')
    raw.removeAttribute('data-starting-style')
    FakeObserver.instances[0].trigger()
    expect(animations).toHaveLength(1)
    cleanup()

    // 再次进场途中 touchstart 立即交还控制权
    const second = createFakeElement(['data-open', 'data-starting-style'])
    const cleanupSecond = attachPopupMotion(second.el)
    second.raw.dispatch('touchstart')
    expect(second.animations[0].cancel).toHaveBeenCalled()
    cleanupSecond()
  })

  it('遮罩淡入淡出各只播一次，清理后不再响应属性变化', () => {
    const { el, animations, attrSet } = createFakeElement(['data-open'])
    const cleanup = attachOverlayMotion(el)
    expect(animations).toHaveLength(1)
    expect(animations[0].keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }])

    attrSet.add('data-ending-style')
    FakeObserver.instances[0].trigger()
    FakeObserver.instances[0].trigger()
    expect(animations).toHaveLength(2)
    expect(animations[1].keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }])

    cleanup()
    expect(FakeObserver.instances[0].disconnect).toHaveBeenCalled()
    expect(animations[1].cancel).toHaveBeenCalled()
  })
})
