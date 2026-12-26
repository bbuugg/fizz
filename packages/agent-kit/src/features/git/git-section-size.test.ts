/** 防止拖动一条分隔线改变第三栏高度，或把标题和正文拖没。 */
import { describe, expect, it } from 'vitest'
import { resizeSections } from './git-section-size'

const weights = { changes: 1, history: 1, stashes: 1 }
describe('Git 分区高度', () => {
  it('历史收起时可跨过标题调整更改与贮藏', () => {
    expect(resizeSections(weights, 'changes', 'stashes', 400, 100)).toEqual({ changes: 1.5, history: 1, stashes: 0.5 })
  })
  it('保留第三栏和相邻两栏的总高度', () => {
    const start = { ...weights, history: 2 }
    expect(resizeSections(start, 'history', 'stashes', 300, -100)).toEqual({ changes: 1, history: 1, stashes: 2 })
  })
  it('限制拖动范围并处理空间不足', () => {
    expect(resizeSections(weights, 'changes', 'history', 112, -300).changes).toBe(0.5)
    expect(resizeSections(weights, 'changes', 'history', 112, 300).history).toBe(0.5)
    expect(resizeSections(weights, 'changes', 'history', 40, 10)).toEqual(weights)
  })
})
