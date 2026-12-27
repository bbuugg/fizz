/** 防回归：动态结果只能落在当前搜索范围；静态声明和动作都不能绕过 JSON / surface 边界。 */
import { describe, expect, it } from 'vitest'
import { parsePluginPalette, parsePaletteQuery, parsePaletteResult } from './plugin-palette'

const action = { type: 'surface', surfaceId: 'tool' }
const leaf = { id: 'json', title: 'JSON', kind: 'action', action }
const query = parsePaletteQuery({ providerId: 'tools', query: 'json', path: ['text'], limit: 5 })
describe('palette manifest', () => {
  it('静态目录和动作保留各自图标', () => {
    const icon = 'data:image/svg+xml,%3Csvg%2F%3E'
    const parsed = parsePluginPalette([{ id: 'tools', title: 'T', items: [{ id: 'text', title: '文本', kind: 'page', icon, children: [{ ...leaf, icon }] }] }])
    expect(parsed[0].items?.[0]).toMatchObject({ icon, children: [{ ...leaf, icon }] })
  })
  it('条目图标拒绝远程地址、脚本和超长数据', () => {
    for (const icon of ['https://example.com/icon.svg', 'javascript:alert(1)', 'data:text/html,evil', 'data:image/png,' + 'a'.repeat(64_000)]) {
      expect(() => parsePluginPalette([{ id: 'tools', title: 'T', items: [{ ...leaf, icon }] }])).toThrow()
      expect(() => parsePaletteResult({ items: [{ ...leaf, icon, path: ['text', 'json'] }] }, query)).toThrow()
    }
  })
  it('动态结果保留条目图标', () => {
    const icon = 'data:image/png;base64,aGVsbG8='
    expect(parsePaletteResult({ items: [{ ...leaf, icon, path: ['text', 'json'] }] }, query).items[0]).toHaveProperty('icon', icon)
  })
  it('允许独立 RPC 数据源、静态多级树和不同父级的同名 ID', () => {
    expect(parsePluginPalette([{ id: 'tools', title: '工具箱', items: [{ id: 'text', title: '文本', kind: 'page', children: [leaf] }, leaf] },
      { id: 'data', title: '动态', rpc: 'palette.search' }], [{ id: 'tool' }])).toHaveLength(2)
  })
  it.each([
    [{ id: 'tools', title: 'T', items: [], rpc: 'search' }],
    [{ id: 'tools', title: 'T' }],
    [{ id: 'tools', title: 'T', items: [leaf, leaf] }],
    [{ id: 'tools', title: 'T', items: [{ ...leaf, action: { type: 'url', url: 'javascript:alert(1)' } }] }],
    [{ id: 'tools', title: 'T', items: [leaf], unknown: true }],
  ])('拒绝非法声明 %j', raw => expect(() => parsePluginPalette(raw, [{ id: 'tool' }])).toThrow())
  it('不能跳到别的插件面或设置等非 tab 面', () => {
    expect(() => parsePluginPalette([{ id: 'tools', title: 'T', items: [leaf] }], [])).toThrow()
    expect(() => parsePluginPalette([{ id: 'tools', title: 'T', items: [leaf] }], [{ id: 'tool', placement: 'settings' }])).toThrow()
  })
  it('限制条目数和树深度', () => {
    expect(() => parsePluginPalette([{ id: 'tools', title: 'T', items: Array.from({ length: 2001 }, (_, i) => ({ ...leaf, id: String(i) })) }])).toThrow()
    let item: unknown = leaf
    for (let i = 0; i < 34; i++) item = { id: 'dir', title: 'D', kind: 'page', children: [item] }
    expect(() => parsePluginPalette([{ id: 'tools', title: 'T', items: [item] }])).toThrow()
  })
})
describe('palette query / result', () => {
  it('归一化词、限制分页和路径长度', () => {
    expect(parsePaletteQuery({ providerId: 'tools', query: '  json ', path: [] })).toMatchObject({ query: 'json', limit: 30 })
    for (const patch of [{ limit: 51 }, { query: 'a'.repeat(257) }, { path: Array(33).fill('a') }, { locale: 'xx' }]) {
      expect(() => parsePaletteQuery({ ...query, ...patch })).toThrow()
    }
  })
  it('正文命中不要求标题含关键词，路径身份允许同名叶节点', () => {
    expect(parsePaletteResult({ items: [{ ...leaf, title: '格式化', path: ['text', 'json'] }] }, query).items[0].title).toBe('格式化')
  })
  it.each([
    { items: [{ ...leaf, path: ['other', 'json'] }] },
    { items: [{ ...leaf, path: ['text', 'wrong'] }] },
    { items: [{ ...leaf, path: ['text', 'json'] }, { ...leaf, path: ['text', 'json'] }] },
    { items: [{ ...leaf, path: ['text', 'json'], action: { type: 'eval', code: 'evil' } }] },
    { items: [{ ...leaf, path: ['text', 'json'], children: [] }] },
  ])('拒绝越界或损坏结果 %j', raw => expect(() => parsePaletteResult(raw, query)).toThrow())
  it('空词只列直接子项，有词才能搜索后代', () => {
    const result = { items: [{ ...leaf, path: ['text', 'nested', 'json'] }], nextCursor: 'next' }
    expect(parsePaletteResult(result, query).nextCursor).toBe('next')
    expect(() => parsePaletteResult(result, { ...query, query: '' })).toThrow()
    expect(() => parsePaletteResult({ items: [leaf] }, { ...query, limit: 0 })).toThrow()
  })
})
