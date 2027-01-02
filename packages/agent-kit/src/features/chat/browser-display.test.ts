/** 防回归：不同主题的两端不能反复把共享状态写回；显示设置只提交用户编辑的字段，不能覆盖别人的尺寸。 */
import { describe, expect, it } from 'vitest'
import type { BrowserDisplay } from '@fizz/workspace/browser-types'
import { browserDisplayPatch, nextBrowserThemeIntent, type BrowserThemeIntent } from './browser-display'

const display: BrowserDisplay = { width: 1280, height: 800, mode: 'desktop', dpr: 1, touch: false,
  scheme: null, systemScheme: 'light', quality: 70, fps: 30, idleMinutes: 0 }

describe('浏览器多客户端显示协同', () => {
  it('两端主题不一致时各自最多发一次意图，收下行快照不再产生回写', () => {
    const clients: { theme: 'light' | 'dark'; intent: BrowserThemeIntent | null }[] = [
      { theme: 'light', intent: null }, { theme: 'dark', intent: null }
    ]
    let shared = { ...display }
    let writes = 0
    for (let round = 0; round < 20; round++) {
      for (const client of clients) {
        const next = nextBrowserThemeIntent(client.intent, { scope: 'conversation:tab-1', theme: client.theme,
          visible: true, readOnly: false, display: shared })
        client.intent = next.intent
        if (next.patch) { shared = { ...shared, ...next.patch }; writes++ }
      }
    }
    expect(writes).toBe(1)
    expect(shared.systemScheme).toBe('dark')
    expect(shared.width).toBe(1280)
  })
  it('用户切换本地主题可以更新，另一端改了主题 / 预设却不触发旧客户端反抢', () => {
    const previous = { scope: 'tab-1', theme: 'light' as const }
    const next = nextBrowserThemeIntent(previous, { ...previous, visible: true, readOnly: false,
      display: { ...display, width: 375, height: 667, systemScheme: 'dark' } })
    expect(next.patch).toBeUndefined()
    const localChange = nextBrowserThemeIntent(previous, { ...previous, theme: 'dark', visible: true, readOnly: false, display })
    expect(localChange.patch).toEqual({ systemScheme: 'dark' })
  })
  it('隐藏、只读和显式配色时不自动发命令；断线后重新建立一次同步意图', () => {
    const current = { scope: 'tab-1', theme: 'dark' as const, visible: true, readOnly: false, display }
    expect(nextBrowserThemeIntent(null, { ...current, visible: false }).patch).toBeUndefined()
    expect(nextBrowserThemeIntent(null, { ...current, readOnly: true }).patch).toBeUndefined()
    expect(nextBrowserThemeIntent(null, { ...current, display: { ...display, scheme: 'light' } }).patch).toBeUndefined()
    expect(nextBrowserThemeIntent({ scope: 'tab-1', theme: 'dark' }, { ...current, display: undefined }).intent).toBeNull()
    expect(nextBrowserThemeIntent(null, current).patch).toEqual({ systemScheme: 'dark' })
  })
  it('只改 width 时不回写旧 height / fps / theme；未编辑字段跟随远端最新快照', () => {
    const remote = { ...display, height: 900, quality: 90, systemScheme: 'dark' as const }
    expect(browserDisplayPatch(remote, { width: 375 })).toEqual({ width: 375 })
    expect(browserDisplayPatch(remote, { width: remote.width, quality: undefined })).toEqual({})
    expect(browserDisplayPatch(remote, { scheme: null })).toEqual({})
    expect(browserDisplayPatch({ ...remote, scheme: 'dark' }, { scheme: null })).toEqual({ scheme: null })
  })
})
