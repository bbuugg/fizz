/** 防止清单增量漏增删改 / 破坏未变化条目的引用，重连的全量基线由 WS init 保证。 */
import { describe, expect, it } from 'vitest'
import { applyListPatch, diffList } from './list-patch'

describe('list patch', () => {
  it('一万条只传变动项，合并保留其余引用并排序', () => {
    const before = Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), updatedAt: i }))
    const changed = { ...before[2], updatedAt: 20_000 }
    const after = [...before.slice(1, 2), changed, ...before.slice(3), { id: 'new', updatedAt: 30_000 }]
    const patch = diffList(before, after)
    expect(patch).toEqual({ upsert: [changed, { id: 'new', updatedAt: 30_000 }], remove: ['0'] })
    const merged = applyListPatch(before, patch)
    expect(merged.slice(0, 2).map(item => item.id)).toEqual(['new', '2'])
    expect(merged.find(item => item.id === '3')).toBe(before[3])
    expect(applyListPatch(merged, { upsert: [], remove: [] })).toBe(merged)
  })
})
