/** 防回归：各来源按 semver 识别更新；批量清单合并随包与在线插件，同 ID 只更新一次。 */
import { describe, expect, it } from 'vitest'
import { collectPluginUpdates, pluginUpdateVersion } from './plugin-update'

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

// 批量更新必须同时覆盖随包库与在线库，不受当前库标签或搜索影响。
describe('collectPluginUpdates', () => {
  const item = (id: string, version = '2.0.0', installed = true, updateAvailable = true) => ({
    id, name: id, version, installed, installedVersion: '1.0.0', updateAvailable
  })

  it('合并两种来源，只纳入已安装且确有更新的插件', () => {
    expect(collectPluginUpdates(
      [item('bundled'), item('not-installed', '2.0.0', false)],
      [item('remote'), item('current', '1.0.0', true, false)]
    ).map(({ id, source }) => ({ id, source }))).toEqual([
      { id: 'bundled', source: 'catalog' }, { id: 'remote', source: 'online' }
    ])
  })

  it('同 ID 只更新一次，选择较新版本；版本相同时优先随包库', () => {
    expect(collectPluginUpdates(
      [item('newer-online', '1.1.0'), item('newer-bundled', '1.10.0'), item('same')],
      [item('newer-online', '1.10.0'), item('newer-bundled', '1.9.0'), item('same')]
    ).map(({ id, source, version }) => ({ id, source, version }))).toEqual([
      { id: 'newer-online', source: 'online', version: '1.10.0' },
      { id: 'newer-bundled', source: 'catalog', version: '1.10.0' },
      { id: 'same', source: 'catalog', version: '2.0.0' }
    ])
  })

  it('某个目录尚未加载或版本无效时，仍能收集另一个目录的有效更新', () => {
    expect(collectPluginUpdates(null, [item('remote'), item('invalid', 'broken')]).map(item => item.id)).toEqual(['remote'])
    expect(collectPluginUpdates([item('bundled')], null).map(item => item.id)).toEqual(['bundled'])
    expect(collectPluginUpdates(null, null)).toEqual([])
  })
})
