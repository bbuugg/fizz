/** 防止设置页与面板使用不同单位，或非法配置触发零间隔轮询。 */
import { describe, expect, it } from 'vitest'
import { refreshInterval } from './system-monitor'

describe('系统监控轮询间隔', () => {
  it('沿用旧默认值并拒绝非法间隔', () => {
    expect(refreshInterval(undefined)).toBe(3000)
    expect(refreshInterval('0')).toBe(3000)
    expect(refreshInterval(7000)).toBe(3000)
  })
  it('支持设置项和面板两种表示', () => {
    expect(refreshInterval('5000')).toBe(5000)
    expect(refreshInterval(10000)).toBe(10000)
  })
})
