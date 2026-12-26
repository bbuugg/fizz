/** 防止缩窗、内容增大、缓存异常后手柄落到屏幕外；点击停靠应能走遍可用角落。 */
import { describe, expect, it } from 'vitest'
import { clampWidget, nextCorner } from './overlay-position'

describe('插件浮窗位置', () => {
  const area = { width: 320, height: 480 }
  it('按实际组件尺寸收回越界位置', () => {
    expect(clampWidget({ x: 400, y: -20 }, area, { width: 80, height: 30 })).toEqual({ x: 240, y: 0 })
    expect(clampWidget({ x: Infinity, y: 900 }, area, { width: 30, height: 500 })).toEqual({ x: 0, y: 0 })
  })
  it('从任意位置开始顺时针换角', () => {
    const max = { x: 240, y: 450 }
    let p = { x: 12, y: 50 }
    for (const [x, y] of [[240, 0], [240, 450], [0, 450], [0, 0]]) {
      p = nextCorner(p, max)
      expect(p).toEqual({ x, y })
    }
  })
  it('只剩一条轴时也能来回停靠', () => {
    expect(nextCorner({ x: 0, y: 48 }, { x: 0, y: 60 })).toEqual({ x: 0, y: 0 })
    expect(nextCorner({ x: 0, y: 0 }, { x: 90, y: 0 })).toEqual({ x: 90, y: 0 })
  })
})
