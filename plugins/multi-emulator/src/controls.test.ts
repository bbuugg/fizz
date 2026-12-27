/** 防止全局默认按键映射丢失槽位、校验失效或把 EmulatorJS 删除的平台无关槽位误判成用户自定义。 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONTROL_BINDINGS,
  cloneDefaultControls,
  keyboardLabel,
  matchesDefaultControls,
  normalizeDefaultControls,
  toEmulatorControllers
} from './controls'

describe('默认按键映射', () => {
  it('规范化只保留 0~29 的合法键值并补齐空槽位', () => {
    const normalized = normalizeDefaultControls({
      '0': { key: 90, pad: 'BUTTON_1' },
      '29': { key: 300, pad: 'UNKNOWN' },
      foo: { key: 65, pad: 'SELECT' }
    })
    expect(normalized?.['0']).toEqual({ key: 90, pad: 'BUTTON_1' })
    expect(normalized?.['29']).toEqual({ key: null, pad: null })
    expect(normalized?.['30']).toBeUndefined()
    expect(normalizeDefaultControls({})).toBeUndefined()
    expect(normalizeDefaultControls(null)).toBeUndefined()
  })

  it('转换为 EmulatorJS defaultControllers 时包含四名玩家且值原样透传', () => {
    const controllers = toEmulatorControllers(cloneDefaultControls())
    expect(Object.keys(controllers)).toEqual(['0', '1', '2', '3'])
    expect(controllers['0']!['0']).toEqual({ value: 88, value2: 'BUTTON_2' })
    expect(controllers['0']!['14']).toEqual({ value2: 'LEFT_STICK' })
    expect(controllers['0']!['27']).toEqual({})
    expect(controllers['1']).toEqual({})
  })

  it('平台不使用的槽位被 EmulatorJS 删除后仍算默认；用户改键或清空则算自定义', () => {
    const expected = toEmulatorControllers(cloneDefaultControls())
    const nesSaved = {
      '0': {
        '0': { value: 88, value2: 'BUTTON_2' },
        '8': { value: 90, value2: 'BUTTON_1' },
        '24': { value: 49 }
      },
      '1': {}, '2': {}, '3': {}
    }
    expect(matchesDefaultControls(nesSaved, expected)).toBe(true)
    expect(matchesDefaultControls({
      '0': { ...nesSaved['0'], '8': { value: 75, value2: 'BUTTON_1' } }
    }, expected)).toBe(false)
    expect(matchesDefaultControls({
      '0': { ...nesSaved['0'], '0': { value: 0, value2: '' } }
    }, expected)).toBe(false)
    expect(matchesDefaultControls({
      '0': nesSaved['0'],
      '1': { '0': { value: 88, value2: 'BUTTON_2' } }
    }, expected)).toBe(false)
  })

  it('内置默认值包含 EmulatorJS 的 1/2/3 快速存档热键与空的快进/倒带/慢动作槽位', () => {
    expect(DEFAULT_CONTROL_BINDINGS['24']).toEqual({ key: 49, pad: null })
    expect(DEFAULT_CONTROL_BINDINGS['25']).toEqual({ key: 50, pad: null })
    expect(DEFAULT_CONTROL_BINDINGS['26']).toEqual({ key: 51, pad: null })
    expect(DEFAULT_CONTROL_BINDINGS['27']).toEqual({ key: null, pad: null })
    expect(DEFAULT_CONTROL_BINDINGS['28']).toEqual({ key: null, pad: null })
    expect(DEFAULT_CONTROL_BINDINGS['29']).toEqual({ key: null, pad: null })
  })

  it('键盘标签覆盖方向键、字母、数字与特殊键', () => {
    expect(keyboardLabel(38)).toBe('↑')
    expect(keyboardLabel(88)).toBe('X')
    expect(keyboardLabel(49)).toBe('1')
    expect(keyboardLabel(13)).toBe('Enter')
    expect(keyboardLabel(null)).toBe('')
  })
})
