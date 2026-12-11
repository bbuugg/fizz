/**
 * 防回归：侧栏重排动画的位移**只按索引算**，不测量 DOM。
 *
 * 归档 / 取消归档 / 置顶之后那几个行要「滑过去」，位移就是 `旧下标 - 新下标` 行。曾经的做法
 * 是逐行 `getBoundingClientRect()` + 动画高度，长清单上每帧都在量，拖一下归档区就卡；
 * 这里钉住纯计算：新增 / 移除的行不在表里（它们走进场 / 直接消失），没挪位置也不给 0 位移。
 */
import { describe, expect, it } from 'vitest'
import { reorderShifts } from './reorder-shift'

describe('reorderShifts', () => {
  it('只给出位置真变了的行，新增 / 移除的都不在表里', () => {
    expect([...reorderShifts(['a', 'b', 'c'], ['c', 'a', 'd'])]).toEqual([
      ['c', 2],
      ['a', -1],
    ])
  })

  it('顺序没变时是空表（滚动换批、流式重渲染都不该补动画）', () => {
    expect(reorderShifts(['a', 'b'], ['a', 'b']).size).toBe(0)
    expect(reorderShifts([], ['a']).size).toBe(0)
    expect(reorderShifts(['a'], []).size).toBe(0)
  })
})
