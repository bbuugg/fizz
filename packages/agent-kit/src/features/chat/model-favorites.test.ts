/** 防回归：同名模型跨 Agent 收藏互不影响，搜索或配置被移除时只列当前仍可选的收藏。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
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

  it('读取已保存的收藏，增删只改对应模型并写回本机', () => {
    const storage = { getItem: () => JSON.stringify([builtin]), setItem: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    expect(readFavorites()).toEqual(new Set([builtin]))
    toggleModelFavorite(acp)
    expect(readFavorites()).toEqual(new Set([builtin, acp]))
    toggleModelFavorite(builtin)
    expect(storage.setItem).toHaveBeenLastCalledWith('fizz.web.modelFavorites', JSON.stringify([acp]))
  })
})
