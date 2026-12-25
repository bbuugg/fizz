/**
 * 防回归：Base UI 只在 alignItemWithTrigger 生效时给 Select.List 注入滚动样式，
 * 回退成普通定位（或显式 alignItemWithTrigger={false}）后列表必须自己带 overflow-y-auto，
 * 否则长列表不滚、把弹层顶出视口。
 */
import { describe, expect, it } from 'vitest'
import { SELECT_CONTENT_CLASS, SELECT_LIST_SCROLL_CLASS } from './select'


describe('SelectContent 滚动与高度约束', () => {
  it('List 自己负责纵向滚动并允许收缩', () => {
    expect(SELECT_LIST_SCROLL_CLASS).toContain('min-h-0 flex-1 overflow-x-hidden overflow-y-auto')
  })

  it('弹层高度按可用空间封顶，未取到变量时回落到视口高度', () => {
    expect(SELECT_CONTENT_CLASS).toContain(
      'max-h-[min(var(--available-height,calc(100vh_-_2rem)),calc(100vh_-_2rem))]'
    )
  })
})
