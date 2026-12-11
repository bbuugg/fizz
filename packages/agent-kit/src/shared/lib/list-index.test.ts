/** 防止按 id 索引跨清单版本复用旧条目，或漏掉删除项。 */
import { describe, expect, it } from 'vitest'
import { itemById } from './list-index'

describe('itemById', () => {
  it('同一清单复用，新清单重建', () => {
    const old = { id: 'a', title: 'old' }
    const items = [old]
    expect(itemById(items, 'a')).toBe(old)
    expect(itemById(items, 'missing')).toBeUndefined()
    const next = { ...old, title: 'new' }
    expect(itemById([next], 'a')).toBe(next)
    expect(itemById([], 'a')).toBeUndefined()
  })
})
