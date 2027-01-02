/**
 * 防回归：插件按标签分组时，多标签插件要出现在每个所属标签组里，
 * 无标签插件归到末尾的未分组，标签组顺序稳定且过滤非法值。
 */
import { describe, expect, it } from 'vitest'
import { groupPluginsByTag, pluginTagsOf } from './plugin-tags'

const p = (id: string, tags?: unknown) => ({ id, manifest: tags === undefined ? {} : { tags } })

describe('pluginTagsOf', () => {
  it('去空白、去重并忽略非字符串 / 空值', () => {
    expect(pluginTagsOf(p('a', [' 效率 ', '效率', 'AI', 42, '', null]))).toEqual(['效率', 'AI'])
    expect(pluginTagsOf(p('a', 'not-array'))).toEqual([])
    expect(pluginTagsOf(p('a'))).toEqual([])
  })
})

describe('groupPluginsByTag', () => {
  it('多标签插件进入多个分组，未分组排最后', () => {
    const plugins = [p('a', ['效率']), p('b', ['工具', '效率']), p('c'), p('d', ['工具'])]
    const groups = groupPluginsByTag(plugins)
    expect(groups.map((g) => g.tag)).toEqual(['工具', '效率', null])
    expect(groups[0].plugins.map((x) => x.id)).toEqual(['b', 'd'])
    expect(groups[1].plugins.map((x) => x.id)).toEqual(['a', 'b'])
    expect(groups[2].plugins.map((x) => x.id)).toEqual(['c'])
  })

  it('全部有标签时不产生未分组', () => {
    const groups = groupPluginsByTag([p('a', ['x']), p('b', ['x'])])
    expect(groups).toHaveLength(1)
    expect(groups[0].plugins.map((x) => x.id)).toEqual(['a', 'b'])
  })
})
