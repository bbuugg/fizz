/** 防回归：列表移除行留成退场快照、新增行标入场、集合未变时不动进出场标记。 */
import { describe, expect, it } from 'vitest'
import {
  reconcileMobileAnimatedEntries,
  type MobileAnimatedEntry
} from './MobileAnimatedList'

const getKey = (item: { id: string }) => item.id

function make(ids: string[]): MobileAnimatedEntry<{ id: string }>[] {
  return ids.map((id) => ({ key: id, item: { id }, entering: false, exiting: false }))
}

describe('reconcileMobileAnimatedEntries', () => {
  it('keeps rows stable when the list only reorders', () => {
    const next = reconcileMobileAnimatedEntries(
      make(['a', 'b', 'c']),
      [{ id: 'c' }, { id: 'a' }, { id: 'b' }],
      getKey
    )
    expect(next.map((entry) => entry.key)).toEqual(['c', 'a', 'b'])
    expect(next.every((entry) => !entry.entering && !entry.exiting)).toBe(true)
  })

  it('marks a newly added row as entering in its new position', () => {
    const next = reconcileMobileAnimatedEntries(
      make(['a', 'b']),
      [{ id: 'new' }, { id: 'a' }, { id: 'b' }],
      getKey
    )
    expect(next.map((entry) => entry.key)).toEqual(['new', 'a', 'b'])
    expect(next.find((entry) => entry.key === 'new')?.entering).toBe(true)
    expect(next.filter((entry) => entry.key !== 'new').every((entry) => !entry.entering)).toBe(true)
  })

  it('keeps a removed row as an exiting snapshot in its old position', () => {
    const next = reconcileMobileAnimatedEntries(
      make(['a', 'b', 'c']),
      [{ id: 'a' }, { id: 'c' }],
      getKey
    )
    expect(next.map((entry) => entry.key)).toEqual(['a', 'b', 'c'])
    expect(next.find((entry) => entry.key === 'b')).toMatchObject({
      entering: false,
      exiting: true,
      item: { id: 'b' }
    })
  })

  it('keeps already-exiting rows until cleanup and revives a returning row', () => {
    const exiting = reconcileMobileAnimatedEntries(
      make(['a', 'b']),
      [{ id: 'a' }],
      getKey
    )
    const stillExiting = reconcileMobileAnimatedEntries(
      exiting,
      [{ id: 'a' }],
      getKey
    )
    expect(stillExiting.map((entry) => entry.key)).toEqual(['a', 'b'])
    expect(stillExiting[1].exiting).toBe(true)

    const revived = reconcileMobileAnimatedEntries(
      exiting,
      [{ id: 'a' }, { id: 'b' }],
      getKey
    )
    expect(revived.map((entry) => entry.key)).toEqual(['a', 'b'])
    expect(revived[1]).toMatchObject({ entering: false, exiting: false })
  })
})
