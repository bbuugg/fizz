/** 防止系统提示音和应用音效叠加，或音效绕过通知总开关。只模拟通知桥与播放设备。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notify, saveNotifyEnabled, type NotifyOptions } from './notify'

const mocks = vi.hoisted(() => ({
  prefs: new Map<string, string>(),
  play: vi.fn(),
  ready: vi.fn(),
  toast: vi.fn(),
  system: vi.fn(),
  host: {} as { notify?: ReturnType<typeof vi.fn> }
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@fizz/agent-client/host', () => ({ getAgentHost: () => mocks.host }))
vi.mock('./prefs-sync', () => ({
  subscribePrefs: vi.fn(),
  readPref: (key: string) => mocks.prefs.get(key) ?? null,
  writePref: (key: string, value: string) => mocks.prefs.set(key, value)
}))
vi.mock('./notification-sound', async (original) => ({
  ...await original<typeof import('./notification-sound')>(),
  canPlaySound: mocks.ready,
  playSound: mocks.play
}))

const options: NotifyOptions = { title: '消息', eventId: 'done', sound: 'done', alreadyInView: true }
beforeEach(() => {
  mocks.prefs.clear()
  mocks.prefs.set('fizz.web.recentNotifications', JSON.stringify({ events: [], sounds: {} }))
  mocks.ready.mockReturnValue(true)
  delete mocks.host.notify
  vi.useFakeTimers()
  vi.stubGlobal('window', { Notification: class {} })
  vi.stubGlobal('document', { visibilityState: 'hidden', hasFocus: () => false })
  vi.stubGlobal('Notification', class {
    static permission = 'granted'
    constructor(_title: string, input: NotificationOptions) { mocks.system(input) }
  })
})
afterEach(() => {
  saveNotifyEnabled(true)
  vi.clearAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('后台通知只响一次', () => {
  it.each([
    [true, true, 1],
    [false, false, 0]
  ] as const)('Web Audio 可用 %s 时系统静音 %s', async (ready, silent, plays) => {
    mocks.ready.mockReturnValue(ready)
    const pending = notify(options)
    await vi.advanceTimersByTimeAsync(200)
    await pending
    expect(mocks.system).toHaveBeenCalledWith({ silent })
    expect(mocks.play).toHaveBeenCalledTimes(plays)
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('关闭事件声音后即使无法播放也不让系统补响', async () => {
    mocks.ready.mockReturnValue(false)
    mocks.prefs.set('fizz.web.notifyDone', '0')
    mocks.host.notify = vi.fn().mockResolvedValue(true)
    await notify(options)
    expect(mocks.host.notify).toHaveBeenCalledWith(expect.objectContaining({ silent: true }))
    expect(mocks.play).not.toHaveBeenCalled()
  })

  it('桌面窗口隐藏时主进程的判定优先于文档焦点', async () => {
    vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true })
    mocks.host.notify = vi.fn().mockResolvedValue(true)
    await notify(options)
    expect(mocks.play).toHaveBeenCalledTimes(1)
    expect(mocks.host.notify).toHaveBeenCalledWith(expect.objectContaining({ silent: true }))
  })

  it('始终播放时正在看的会话也响，但前台仍不弹 toast', async () => {
    vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true })
    mocks.prefs.set('fizz.web.notifyTiming', 'always')
    await notify(options)
    expect(mocks.play).toHaveBeenCalledTimes(1)
    expect(mocks.toast).not.toHaveBeenCalled()
    expect(mocks.system).not.toHaveBeenCalled()
  })

  it('等待前台页认领期间关闭总开关，取消两条通道', async () => {
    const pending = notify(options)
    saveNotifyEnabled(false)
    await vi.advanceTimersByTimeAsync(200)
    await pending
    expect(mocks.play).not.toHaveBeenCalled()
    expect(mocks.system).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
  })
})
