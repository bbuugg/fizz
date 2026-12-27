// 防止去掉 iframe 后生命周期泄漏、多个游戏抢占宿主输入，以及容器坐标退回页面坐标。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGameEnvironment, gameRect } from './runtime'

function browser() {
  const body = Object.assign(new EventTarget(), { className: '', tabIndex: 0 })
  const shadow = Object.assign(new EventTarget(), { replaceChildren: vi.fn(), activeElement: body })
  let visible = true
  const host = Object.assign(new EventTarget(), {
    shadowRoot: shadow, clientWidth: 500, clientHeight: 400,
    getBoundingClientRect: () => ({ left: 200, top: 100 }), getClientRects: () => visible ? [1] : []
  })
  const document = Object.assign(new EventTarget(), { createElement: vi.fn(() => body), createTextNode: vi.fn(), activeElement: host as EventTarget | null, hidden: false })
  let resize = () => {}
  let intersect = (_visible: boolean) => {}
  const observer = { disconnect: vi.fn(), observe: vi.fn() }
  const intersection = { disconnect: vi.fn(), observe: vi.fn() }
  const audio = Object.assign(new EventTarget(), {
    state: 'running', close: vi.fn().mockResolvedValue(undefined),
    suspend: vi.fn(async () => { audio.state = 'suspended' }),
    resume: vi.fn(async () => { audio.state = 'running' })
  })
  class Audio { constructor() { return audio } }
  class Observer { constructor(callback: () => void) { resize = callback; return observer } }
  class Intersection { constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { intersect = visible => callback([{ isIntersecting: visible }]); return intersection } }
  class Reader {}
  const window = Object.assign(new EventTarget(), {
    AudioContext: Audio, performance: { now: () => performance.now() }, matchMedia: vi.fn(), getComputedStyle: vi.fn(),
    requestAnimationFrame: (callback: (time: number) => void) => setTimeout(() => callback(16), 16),
    cancelAnimationFrame: clearTimeout, setTimeout, clearTimeout, setInterval, clearInterval,
    scrollX: 0, scrollY: 0
  })
  vi.stubGlobal('document', document)
  vi.stubGlobal('window', window)
  vi.stubGlobal('ResizeObserver', Observer)
  vi.stubGlobal('FileReader', Reader)
  vi.stubGlobal('IntersectionObserver', Intersection)
  vi.stubGlobal('KeyboardEvent', class extends Event {
    constructor(type: string, init: KeyboardEventInit = {}) {
      super(type, init)
      for (const [key, value] of Object.entries(init)) Object.defineProperty(this, key, { value })
    }
  })
  vi.stubGlobal('DOMRect', { fromRect: (rect: object) => rect })
  return {
    host: host as unknown as HTMLDivElement, window, shadow, document, observer, intersection, audio,
    setVisible(value: boolean) { visible = value; resize() },
    intersect(value: boolean) { intersect(value) }
  }
}

describe('native game environment', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('退出时取消帧、超时、周期任务、尺寸监听与音频', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const tick = vi.fn()
    env.requestAnimationFrame(tick)
    env.setTimeout(tick, 100)
    env.setInterval(tick, 100)
    Reflect.construct(env.window.AudioContext, [])
    env.dispose()
    vi.advanceTimersByTime(1000)
    expect(tick).not.toHaveBeenCalled()
    expect(fake.audio.close).toHaveBeenCalledOnce()
    expect(fake.observer.disconnect).toHaveBeenCalledOnce()
    expect(fake.shadow.replaceChildren).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('主动取消任务后不会运行，已完成超时也不会保留清理工作', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const tick = vi.fn()
    env.cancelAnimationFrame(env.requestAnimationFrame(tick))
    env.clearTimeout(env.setTimeout(tick, 20))
    env.clearInterval(env.setInterval(tick, 20))
    env.setTimeout(tick, 10)
    vi.advanceTimersByTime(100)
    expect(tick).toHaveBeenCalledOnce()
    env.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('键盘监听只接在自己的 shadow root 上，退出后移除', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const keydown = vi.fn()
    env.window.addEventListener('keydown', keydown)
    fake.window.dispatchEvent(new Event('keydown'))
    expect(keydown).not.toHaveBeenCalled()
    fake.shadow.dispatchEvent(new Event('keydown'))
    expect(keydown).toHaveBeenCalledOnce()
    env.dispose()
    fake.shadow.dispatchEvent(new Event('keydown'))
    expect(keydown).toHaveBeenCalledOnce()
  })

  it('确认弹窗在游戏退出后返回同意，也不能继续破坏性操作', async () => {
    const fake = browser()
    let approve!: (value: boolean) => void
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: () => new Promise(resolve => { approve = resolve }) })
    const confirmation = env.confirm('reset')
    env.dispose()
    approve(true)
    expect(await confirmation).toBe(false)
  })

  it('保留单独 Ctrl 的游戏操作，但不把 Ctrl / Cmd 组合快捷键交给游戏', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const keydown = vi.fn()
    env.window.addEventListener('keydown', keydown)
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', code: 'ControlRight', ctrlKey: true }))
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true }))
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true }))
    expect(keydown).toHaveBeenCalledOnce()
    expect(keydown.mock.calls[0]![0].code).toBe('ControlRight')
    env.dispose()
  })

  it('坦克允许按住 Ctrl 射击时转向，但不会放行未声明的宿主组合快捷键', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const keydown = vi.fn()
    env.window.addEventListener('keydown', keydown)
    env.installKeyboardBoundary({ controlKeys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] })
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true }))
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true }))
    expect(keydown).toHaveBeenCalledOnce()
    expect(keydown.mock.calls[0]![0].code).toBe('ArrowLeft')
    env.dispose()
  })

  it('焦点离开游戏和窗口失焦时释放已按下的键，不依赖游戏自己监听 blur', async () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const held = new Set<string>()
    env.window.addEventListener('keydown', event => held.add((event as KeyboardEvent).code))
    env.window.addEventListener('keyup', event => held.delete((event as KeyboardEvent).code))
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft' }))
    expect(held.has('ArrowLeft')).toBe(true)
    fake.document.activeElement = null
    fake.shadow.dispatchEvent(new Event('focusout'))
    await Promise.resolve()
    expect(held.size).toBe(0)
    fake.document.activeElement = fake.host
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true }))
    fake.window.dispatchEvent(new Event('blur'))
    expect(held.size).toBe(0)
    env.dispose()
  })

  it('隐藏面板后暂停帧与计时器，恢复时只继续剩余延迟且不累计隐藏时间', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const frame = vi.fn(), timeout = vi.fn(), interval = vi.fn()
    env.requestAnimationFrame(frame)
    env.setTimeout(timeout, 100)
    env.setInterval(interval, 100)
    vi.advanceTimersByTime(10)
    fake.setVisible(false)
    const time = env.performance.now()
    vi.advanceTimersByTime(5000)
    expect(frame).not.toHaveBeenCalled()
    expect(timeout).not.toHaveBeenCalled()
    expect(interval).not.toHaveBeenCalled()
    expect(env.performance.now()).toBe(time)
    fake.setVisible(true)
    vi.advanceTimersByTime(16)
    expect(frame).toHaveBeenCalledOnce()
    expect(frame.mock.calls[0]![0]).toBe(env.performance.now())
    vi.advanceTimersByTime(73)
    expect(timeout).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(timeout).toHaveBeenCalledOnce()
    expect(interval).toHaveBeenCalledOnce()
    env.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('页面隐藏与面板离屏共同控制暂停，恢复一个条件不会提前运行', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const tick = vi.fn(), keydown = vi.fn(), keyup = vi.fn()
    env.window.addEventListener('keydown', keydown)
    env.window.addEventListener('keyup', keyup)
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft' }))
    fake.document.hidden = true
    fake.document.dispatchEvent(new Event('visibilitychange'))
    expect(keyup).toHaveBeenCalledOnce()
    fake.intersect(false)
    env.setTimeout(tick, 10)
    fake.document.hidden = false
    fake.document.dispatchEvent(new Event('visibilitychange'))
    fake.shadow.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight' }))
    vi.advanceTimersByTime(100)
    expect(tick).not.toHaveBeenCalled()
    expect(keydown).toHaveBeenCalledOnce()
    fake.intersect(true)
    vi.advanceTimersByTime(10)
    expect(tick).toHaveBeenCalledOnce()
    env.dispose()
  })

  it('只恢复由宿主暂停的音频，不擅自启动用户暂停的音频', async () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    Reflect.construct(env.window.AudioContext, [])
    fake.setVisible(false)
    await vi.waitFor(() => expect(fake.audio.suspend).toHaveBeenCalledOnce())
    fake.setVisible(true)
    await vi.waitFor(() => expect(fake.audio.resume).toHaveBeenCalledOnce())
    fake.audio.state = 'suspended'
    fake.setVisible(false)
    fake.setVisible(true)
    await Promise.resolve()
    expect(fake.audio.resume).toHaveBeenCalledOnce()
    env.dispose()
  })

  it('没有 IntersectionObserver 时仍通过尺寸和页面可见性暂停，隐藏时新建的任务不会提前执行', () => {
    const fake = browser()
    vi.stubGlobal('IntersectionObserver', undefined)
    fake.setVisible(false)
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const tick = vi.fn()
    env.requestAnimationFrame(tick)
    env.setTimeout(tick, 30)
    vi.advanceTimersByTime(1000)
    expect(tick).not.toHaveBeenCalled()
    fake.setVisible(true)
    vi.advanceTimersByTime(30)
    expect(tick).toHaveBeenCalledTimes(2)
    env.dispose()
  })

  it('多次隐藏恢复不会复制周期任务，回调内部取消也不会被重新排队', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const tick = vi.fn(() => env.clearInterval(id))
    const id = env.setInterval(tick, 100)
    vi.advanceTimersByTime(20)
    fake.setVisible(false)
    vi.advanceTimersByTime(1000)
    fake.setVisible(true)
    vi.advanceTimersByTime(20)
    fake.setVisible(false)
    vi.advanceTimersByTime(1000)
    fake.setVisible(true)
    vi.advanceTimersByTime(59)
    expect(tick).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(tick).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1000)
    expect(tick).toHaveBeenCalledOnce()
    env.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('音频暂停尚未完成就恢复并退出，也不能迟到启动音频', async () => {
    const fake = browser()
    let suspended!: () => void
    fake.audio.suspend.mockImplementation(() => new Promise<void>(resolve => {
      suspended = () => { fake.audio.state = 'suspended'; resolve() }
    }))
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    Reflect.construct(env.window.AudioContext, [])
    fake.setVisible(false)
    await vi.waitFor(() => expect(fake.audio.suspend).toHaveBeenCalledOnce())
    fake.setVisible(true)
    env.dispose()
    suspended()
    await Promise.resolve()
    await Promise.resolve()
    expect(fake.audio.close).toHaveBeenCalledOnce()
    expect(fake.audio.resume).not.toHaveBeenCalled()
  })

  it('隐藏游戏不会为其他面板的鼠标释放事件积压延迟任务', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    fake.setVisible(false)
    fake.window.dispatchEvent(new Event('pointerup'))
    fake.window.dispatchEvent(new Event('mouseup'))
    fake.setVisible(true)
    expect(vi.getTimerCount()).toBe(0)
    env.dispose()
  })

  it('隐藏时退出后，迟到可见性通知不会恢复任务或音频', async () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const tick = vi.fn()
    fake.setVisible(false)
    env.requestAnimationFrame(tick)
    env.setInterval(tick, 10)
    env.dispose()
    fake.intersect(true)
    fake.setVisible(true)
    vi.advanceTimersByTime(100)
    await Promise.resolve()
    expect(tick).not.toHaveBeenCalled()
    expect(fake.audio.resume).not.toHaveBeenCalled()
    expect(fake.intersection.disconnect).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('坐标与尺寸使用本游戏视口，移动面板后仍匹配', () => {
    const fake = browser()
    const env = createGameEnvironment(fake.host, { error: vi.fn(), confirm: vi.fn() })
    const element = { getBoundingClientRect: () => ({ left: 230, top: 140, width: 100, height: 80 }) }
    expect(gameRect(element as unknown as Element, fake.host)).toEqual({ x: 30, y: 40, width: 100, height: 80 })
    expect(env.getGamePoint({ clientX: 250, clientY: 180, pageX: 250, pageY: 180 }, 'clientX')).toBe(50)
    expect(env.window.innerWidth).toBe(500)
    expect(env.window.innerHeight).toBe(400)
    env.dispose()
  })
})
