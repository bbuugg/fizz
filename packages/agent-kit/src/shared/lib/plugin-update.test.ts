/** 防回归：本地目录、压缩包和 Git 确认时按真正的 semver 识别更新，不先触发覆盖错误。 */
import { describe, expect, it } from 'vitest'
import { pluginUpdateVersion } from './plugin-update'

const installed = [{ id: 'demo', manifest: { version: '1.2.3' } }]

describe('pluginUpdateVersion', () => {
  it.each(['1.2.4', '1.10.0', '2.0.0-beta.1'])('更高版本 %s 显示更新及原版本', (version) => {
    expect(pluginUpdateVersion({ id: 'demo', version }, installed)).toBe('1.2.3')
  })
  it.each(['1.2.3', '1.2.3+build.2', '1.2.3-beta.1', '1.1.0', 'broken', '', undefined])('相同、较旧或无效版本 %s 不显示更新', (version) => {
    expect(pluginUpdateVersion({ id: 'demo', version }, installed)).toBeUndefined()
  })
  it('不能按名称更新其他 ID，也不把未知已装版本推断成可更新', () => {
    expect(pluginUpdateVersion({ id: 'other', version: '2.0.0' }, installed)).toBeUndefined()
    expect(pluginUpdateVersion({ id: 'demo', version: '2.0.0' }, [{ id: 'demo', manifest: {} }])).toBeUndefined()
    expect(pluginUpdateVersion({ id: 'demo', version: '2.0.0' }, [{ id: 'demo', manifest: { version: 'bad' } }])).toBeUndefined()
    expect(pluginUpdateVersion(null, installed)).toBeUndefined()
  })
  it('确认期间刷新列表后，以最新已装版本重新计算', () => {
    expect(pluginUpdateVersion({ id: 'demo', version: '1.3.0' }, [{ id: 'demo', manifest: { version: '1.4.0' } }])).toBeUndefined()
    expect(pluginUpdateVersion({ id: 'demo', version: '1.3.0' }, [])).toBeUndefined()
  })
  it('正确比较预发布数字版本', () => {
    expect(pluginUpdateVersion({ id: 'demo', version: '2.0.0-beta.10' }, [{ id: 'demo', manifest: { version: '2.0.0-beta.2' } }])).toBe('2.0.0-beta.2')
  })
})
