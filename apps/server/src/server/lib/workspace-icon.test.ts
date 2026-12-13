// 防回归：项目图标只接受合法的图片 data URL，且不能把大图塞进工作区状态推送。
import { describe, expect, it } from 'vitest'
import { normalizeIconData } from './workspace-icon'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('normalizeIconData', () => {
  it('接受合法图片 data URL，mime 大小写归一', () => {
    expect(normalizeIconData(PNG)).toBe(PNG)
    expect(normalizeIconData('data:image/PNG;base64,iVBORw0KGgo=')).toBe(PNG)
  })

  it('null / 空串 = 清除图标', () => {
    expect(normalizeIconData(null)).toBeNull()
    expect(normalizeIconData(undefined)).toBeNull()
    expect(normalizeIconData('')).toBeNull()
  })

  it('拒绝非 data URL、非图片 mime、非法 base64 与超大图', () => {
    expect(() => normalizeIconData('https://example.com/a.png')).toThrow('base64')
    expect(() => normalizeIconData('data:text/plain;base64,YQ==')).toThrow('只支持')
    expect(() => normalizeIconData('data:image/png;base64,YQ=')).toThrow('合法 base64')
    expect(() => normalizeIconData(123)).toThrow('字符串')
    const huge = `data:image/png;base64,${'A'.repeat(4 * 257 * 1024)}`
    expect(() => normalizeIconData(huge)).toThrow('256 KB')
  })
})
