/** 防止可见会话误响、音效开关被系统通知绕过，以及同一批审批在多个窗口重复播放。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chooseSound, playSound, saveCustomSound } from './notification-sound'
import { claimNotification } from './notification-claim'

const prefs = vi.hoisted(() => new Map<string, string>())
vi.mock('./prefs-sync', () => ({
  readPref: (key: string) => prefs.get(key) ?? null,
  writePref: (key: string, value: string) => prefs.set(key, value)
}))

beforeEach(() => {
  prefs.clear()
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('通知音效偏好', () => {
  it('默认仅跳过正在看的会话，后台忽略当前标签', () => {
    expect(chooseSound('done', false, true)).toBeNull()
    expect(chooseSound('done', false, false)).toEqual({ event: 'done', volume: 50, style: 'glass' })
    expect(chooseSound('done', true, true)).toBeTruthy()
    prefs.set('fizz.web.notifyTiming', 'always')
    expect(chooseSound('done', false, true)).toBeTruthy()
    prefs.set('fizz.web.notifyTiming', 'background')
    expect(chooseSound('done', false, false)).toBeNull()
    expect(chooseSound('done', true, true)).toBeTruthy()
  })

  it('停止、关闭某类、音量为零和关闭音效都静音', () => {
    expect(chooseSound(null, true, false)).toBeNull()
    prefs.set('fizz.web.notifyWait', '0')
    expect(chooseSound('wait', true, false)).toBeNull()
    expect(chooseSound('error', true, false)).toBeTruthy()
    prefs.set('fizz.web.notifyVolume', '0')
    expect(chooseSound('error', true, false)).toBeNull()
    prefs.set('fizz.web.notifyVolume', '100')
    prefs.set('fizz.web.notifySound', '0')
    expect(chooseSound('error', true, false)).toBeNull()
  })

  it('同一批审批保留通知只响一次，不吞错误，过了间隔还能再响', async () => {
    expect(await claimNotification('a', 'wait', false)).toBe('play')
    expect(await claimNotification('b', 'wait', false)).toBe('silent')
    expect(await claimNotification('c', 'error', false)).toBe('play')
    vi.advanceTimersByTime(1250)
    expect(await claimNotification('d', 'wait', false)).toBe('play')
    expect(await claimNotification('a', 'wait', false)).toBe('duplicate')
  })

  it('后台页先收到事件也给正在阅读的前台页优先权', async () => {
    const background = claimNotification('same-event', 'done', true)
    expect(await claimNotification('same-event', null, false)).toBe('silent')
    await vi.advanceTimersByTimeAsync(200)
    expect(await background).toBe('duplicate')
  })

  it('未解锁不排队播放，缺少自定义文件回落到带音量的内置音效', async () => {
    const choice = { style: 'custom', volume: 35, event: 'done' } as const
    expect(await playSound(choice)).toBe(false)
    const start = vi.fn()
    const gain = { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      currentTime = 0
      createGain() { return { gain, connect: vi.fn(), disconnect: vi.fn() } }
      createOscillator() {
        return { start, stop: vi.fn(), connect: (node: GainNode) => node,
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }
      }
    })
    expect(await playSound(choice, true)).toBe(true)
    expect(start).toHaveBeenCalledTimes(2)
    expect(gain.value).toBe(0.35)
    expect(await saveCustomSound(new File([], 'empty.wav'))).toBe('invalid')
    expect(await saveCustomSound(new File([new Uint8Array(1024 * 1024 + 1)], 'large.mp3'))).toBe('invalid')
  })
})
