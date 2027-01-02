/** 防回归：同名模型跨 Agent 收藏互不影响，搜索或配置被移除时只列当前仍可选的收藏。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyServerPrefs, configurePrefsSync } from '../../shared/lib/prefs-sync'
import { normalizePrefsPatch } from '@fizz/workspace/prefs'
import { favoriteKey, filterModelSections, readFavorites, toggleModelFavorite } from './model-favorites'

const builtin = favoriteKey('builtin', 'a', 'same')
const acp = favoriteKey('acp', 'a', 'same')
const sections = [
  { key: 'builtin:a', name: 'Provider', rows: [{ key: builtin, search: 'provider same' }] },
  { key: 'acp:a', name: 'Agent', rows: [{ key: acp, search: 'agent same' }, { key: 'other', search: 'other' }] },
]

afterEach(() => vi.unstubAllGlobals())

describe('跨 Agent 的模型收藏', () => {
  it('按来源分组并沿用模型搜索，移除的配置不会复活', () => {
    const favorites = new Set([builtin, acp, 'removed'])
    expect(filterModelSections(sections, '', favorites).flatMap((s) => s.rows.map((r) => r.key))).toEqual([builtin, acp])
    expect(filterModelSections(sections, 'provider', favorites)).toEqual([sections[0]])
    expect(filterModelSections(sections.slice(0, 1), '', favorites)).toEqual([sections[0]])
    expect(filterModelSections(sections, '', new Set())).toEqual([])
  })

  it('区分不同 Agent、默认模型和含分隔符的标识', () => {
    expect(builtin).not.toBe(acp)
    expect(acp).not.toBe(favoriteKey('acp', 'b', 'same'))
    expect(favoriteKey('acp', 'a')).not.toBe(favoriteKey('acp', 'a', '__default'))
    expect(favoriteKey('acp', 'a:b', 'c')).not.toBe(favoriteKey('acp', 'a', 'b:c'))
  })

  it('旧客户端已迁移其他偏好时仍合并收藏，取消后新客户端能恢复服务端结果', async () => {
    const key = 'fizz.web.modelFavorites'
    const data = new Map([['fizz.web.prefsSyncedOnce', '1'], [key, JSON.stringify([builtin])]])
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) }
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('localStorage', storage)
    vi.useFakeTimers()
    let server = { [key]: JSON.stringify([acp]) }
    configurePrefsSync(async patch => { server = { ...server, ...normalizePrefsPatch(patch) } })
    try {
      applyServerPrefs(server)
      await vi.runAllTimersAsync()
      expect(new Set(JSON.parse(server[key]!))).toEqual(new Set([builtin, acp]))
      toggleModelFavorite(builtin)
      await vi.runAllTimersAsync()
      expect(server[key]).toBe(JSON.stringify([acp]))
      data.clear()
      applyServerPrefs(server)
      expect(readFavorites()).toEqual(new Set([acp]))
      applyServerPrefs({ [key]: '[]' })
      expect(readFavorites().size).toBe(0)
    } finally {
      configurePrefsSync(null)
      vi.useRealTimers()
    }
  })
})
