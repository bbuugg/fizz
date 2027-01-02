/** 防回归：收藏夹全局一份（进服务端偏好同步），不随会话 / 标签 / 端各存一份。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizePrefsPatch } from '@fizz/workspace/prefs'
import { applyServerPrefs, configurePrefsSync } from '../../shared/lib/prefs-sync'
import { readBookmarks, removeBookmark, toggleBookmark } from './browser-bookmarks'

const key = 'fizz.web.browserBookmarks'

afterEach(() => vi.unstubAllGlobals())

describe('全局浏览器收藏夹', () => {
  it('收藏写入服务端偏好，服务端下行可恢复，取消后同步为空', async () => {
    const data = new Map<string, string>([['fizz.web.prefsSyncedOnce', '1']])
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k)
    }
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('localStorage', storage)
    vi.useFakeTimers()
    let server: Record<string, string> = {}
    configurePrefsSync(async (patch) => {
      server = { ...server, ...normalizePrefsPatch(patch) }
    })
    try {
      toggleBookmark('https://example.com/a?token=1#frag')
      await vi.runAllTimersAsync()
      expect(JSON.parse(server[key]!)).toEqual(['https://example.com/a'])

      toggleBookmark('https://example.com/a')
      await vi.runAllTimersAsync()
      expect(JSON.parse(server[key]!)).toEqual([])

      applyServerPrefs({ [key]: JSON.stringify(['https://other.dev/x']) })
      expect(readBookmarks()).toEqual(['https://other.dev/x'])

      removeBookmark('https://other.dev/x?ignored=1')
      await vi.runAllTimersAsync()
      expect(JSON.parse(server[key]!)).toEqual([])
    } finally {
      configurePrefsSync(null)
      vi.useRealTimers()
    }
  })
})
