// 防止队列或附件一次占用超过 70px 时，原本贴底的消息被推到可视区域下方。
import { expect, it } from 'vitest'
import { shouldPinOnResize } from './conversation-resize'

it('输入区连续增高时每次都同步贴底', () => {
  expect(shouldPinOnResize(false, false, 600, 470)).toBe(true)
  expect(shouldPinOnResize(false, false, 470, 380)).toBe(true)
})

it('用户上翻后保留阅读位置，隐藏的标签也不写滚动位置', () => {
  expect(shouldPinOnResize(true, false, 600, 470)).toBe(false)
  expect(shouldPinOnResize(true, true, 600, 470)).toBe(false)
  expect(shouldPinOnResize(false, true, 600, 0)).toBe(false)
})
