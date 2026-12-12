// 这条测试在防什么回归：消息图片预览框必须按图片真实比例收缩。
// 早先用 15rem 固定方框兜底「加载前后不跳」，代价是宽图上下、竖图左右留大片空白；
// 现在改成上限内等比缩放，这里锁住边界（宽图压宽、竖图压高、小图不放大、脏数据回落占位）。
import { describe, expect, it } from 'vitest'
import { fitMessageImageSize } from './message-image-size'

describe('fitMessageImageSize', () => {
  it('宽图按宽度上限缩放，比例保持', () => {
    expect(fitMessageImageSize(1920, 1080)).toEqual({ width: 256, ratio: 256 / 144 })
  })

  it('竖图按高度上限缩放，不会把框撑到 15rem 以上', () => {
    const box = fitMessageImageSize(800, 2400)
    expect(box).not.toBeNull()
    expect(box!.width).toBe(80)
    expect(box!.ratio).toBeCloseTo(1 / 3, 5)
  })

  it('小图保持原尺寸，不放大', () => {
    expect(fitMessageImageSize(120, 80)).toEqual({ width: 120, ratio: 1.5 })
  })

  it('尺寸缺失时返回 null，调用方回落 4:3 占位框', () => {
    expect(fitMessageImageSize(0, 0)).toBeNull()
    expect(fitMessageImageSize(Number.NaN, 100)).toBeNull()
  })
})
