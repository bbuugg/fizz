// 防的回归：
// 1. 滚轮方向反了（向上滚变小）—— 终端 / 编辑器 / 浏览器都是「向上放大」；
// 2. 一路滚到 0 或负数，字号变成 `NaNpx` / `2px`，整块 diff 看不见；
// 3. localStorage 里的脏数据（手改、旧版本写入）让字号变成 NaN，正文直接空白。
import { describe, expect, it } from 'vitest'
import {
  CODE_FONT_SIZE_DEFAULT,
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  clampCodeFontSize,
  parseCodeFontSize,
  stepCodeFontSize
} from './code-font'

describe('clampCodeFontSize', () => {
  it('夹在上下限之内，并取整', () => {
    expect(clampCodeFontSize(14)).toBe(14)
    expect(clampCodeFontSize(14.4)).toBe(14)
    expect(clampCodeFontSize(2)).toBe(CODE_FONT_SIZE_MIN)
    expect(clampCodeFontSize(999)).toBe(CODE_FONT_SIZE_MAX)
  })

  it('NaN / Infinity 回缺省，不产出 NaNpx', () => {
    expect(clampCodeFontSize(Number.NaN)).toBe(CODE_FONT_SIZE_DEFAULT)
    expect(clampCodeFontSize(Number.POSITIVE_INFINITY)).toBe(CODE_FONT_SIZE_DEFAULT)
  })
})

describe('stepCodeFontSize', () => {
  it('向上滚（deltaY < 0）加大，向下滚减小', () => {
    expect(stepCodeFontSize(14, -1)).toBe(15)
    expect(stepCodeFontSize(14, 1)).toBe(13)
  })

  it('到顶 / 到底就停住，不会越界', () => {
    expect(stepCodeFontSize(CODE_FONT_SIZE_MAX, -100)).toBe(CODE_FONT_SIZE_MAX)
    expect(stepCodeFontSize(CODE_FONT_SIZE_MIN, 100)).toBe(CODE_FONT_SIZE_MIN)
  })
})

describe('parseCodeFontSize', () => {
  it('没存过用缺省；存过就用存的值', () => {
    expect(parseCodeFontSize(null, 16)).toBe(16)
    expect(parseCodeFontSize('18', 16)).toBe(18)
  })

  it('不是数字回缺省，越界夹回来', () => {
    expect(parseCodeFontSize('big', 16)).toBe(16)
    expect(parseCodeFontSize('', 16)).toBe(16)
    expect(parseCodeFontSize('999', 16)).toBe(CODE_FONT_SIZE_MAX)
  })
})
