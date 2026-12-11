/** 防回归：已读确认必须等原生前后台状态就绪，回前台要唤醒订阅者；不调用真实原生桥。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({
  getState: vi.fn<() => Promise<{ isActive: boolean }>>(),
  addListener: vi.fn(async (_event: string, _listener: (input: { isActive: boolean }) => void) => ({
    remove: vi.fn()
  }))
}))
vi.mock('@capacitor/app', () => ({ App: app }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
})
afterEach(() => { vi.unstubAllGlobals() })

describe('原生前后台状态订阅', () => {
  it('并发初始化共用 Promise，等待初始状态并在 App 状态变化时通知', async () => {
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } })
    let resolve!: (state: { isActive: boolean }) => void
    app.getState.mockImplementation(() => new Promise((done) => { resolve = done }))
    const native = await import('./native-notify')
    const listener = vi.fn()
    const unsubscribe = native.subscribeNativeAppState(listener)
    const first = native.ensureNativeAppStateTracking()
    expect(native.ensureNativeAppStateTracking()).toBe(first)
    await vi.waitFor(() => expect(app.getState).toHaveBeenCalledTimes(1))
    expect(listener).not.toHaveBeenCalled()
    resolve({ isActive: false })
    await first
    expect(native.isNativeAppForeground()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
    const [event, changeState] = app.addListener.mock.calls[0]
    expect(event).toBe('appStateChange')
    changeState({ isActive: true })
    expect(native.isNativeAppForeground()).toBe(true)
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
    changeState({ isActive: false })
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('网页 / 桌面没有原生壳时不加载 App 桥', async () => {
    const native = await import('./native-notify')
    await native.ensureNativeAppStateTracking()
    expect(app.getState).not.toHaveBeenCalled()
    expect(app.addListener).not.toHaveBeenCalled()
  })
})
