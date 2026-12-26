// 防的回归：扩展设置字段（数组 / 对象 / 枚举）时，静态声明校验与值判定要跟着放行；
// range / action / dependsOn 这类形状错误仍要在 manifest 校验期当场报错。
import { describe, expect, it } from 'vitest'
import { isPluginSettingValue, validateSettingItem, validateSettingItems } from './ui'

describe('validateSettingItems 新字段类型', () => {
  it('接受 multiselect / range / color / path / datetime / json / keyvalue / action', () => {
    const items = validateSettingItems([
      { id: 'multi', title: 'M', type: 'multiselect', options: [{ label: 'A', value: 'a' }] },
      { id: 'range', title: 'R', type: 'range', min: 0, max: 10, step: 0.5 },
      { id: 'color', title: 'C', type: 'color' },
      { id: 'path', title: 'P', type: 'path', pathKind: 'directory' },
      { id: 'at', title: 'T', type: 'datetime' },
      { id: 'raw', title: 'J', type: 'json' },
      { id: 'kv', title: 'K', type: 'keyvalue' },
      { id: 'secretKv', title: 'SK', type: 'keyvalue', secret: true },
      { id: 'run', title: 'Run', type: 'action', action: 'test' }
    ])
    expect(items).toHaveLength(9)
  })

  it('形状不对的声明直接抛错', () => {
    expect(() => validateSettingItem({ id: 'm', title: 'M', type: 'multiselect' })).toThrow(/options/)
    expect(() => validateSettingItem({ id: 'r', title: 'R', type: 'range', min: 0 })).toThrow(/min.*max/)
    expect(() => validateSettingItem({ id: 'r2', title: 'R', type: 'range', min: 1, max: 1 })).toThrow()
    expect(() => validateSettingItem({ id: 'a', title: 'A', type: 'action' })).toThrow(/action/)
    expect(() => validateSettingItem({ id: 'd', title: 'D', type: 'string', dependsOn: { id: 'd' } })).toThrow()
    expect(() => validateSettingItem({ id: 'c', title: 'C', type: 'color', secret: true })).toThrow(/secret/)
  })

  it('重复 id 后者覆盖前者，保持首次出现顺序', () => {
    const items = validateSettingItems([
      { id: 'a', title: 'A1', type: 'string' },
      { id: 'b', title: 'B', type: 'boolean' },
      { id: 'a', title: 'A2', type: 'string' }
    ])
    expect(items.map(item => `${item.id}:${item.title}`)).toEqual(['a:A2', 'b:B'])
  })
})

describe('isPluginSettingValue', () => {
  it('放行标量、数组与嵌套对象（含 null），拒绝非有限数字与非普通对象', () => {
    expect(isPluginSettingValue({ a: [1, 'x', true, null] })).toBe(true)
    expect(isPluginSettingValue(Number.NaN)).toBe(false)
    expect(isPluginSettingValue(new Date())).toBe(false)
    expect(isPluginSettingValue(() => {})).toBe(false)
  })
})
