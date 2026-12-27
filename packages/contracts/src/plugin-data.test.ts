/** 防回归：插件数据集的静态声明与导入信封校验；不合法输入必须在宿主边界被拒绝。 */
import { describe, expect, it } from 'vitest'
import {
  parsePluginDataPackage,
  parsePluginDataTransferDeclarations
} from './plugin-data'

describe('parsePluginDataTransferDeclarations', () => {
  it('接受声明并归一化缺省方向与空白描述', () => {
    expect(parsePluginDataTransferDeclarations([
      { id: 'collections', title: ' 请求集合 ', description: ' 不含密钥 ' },
      { id: 'history', title: '历史', direction: 'export' }
    ])).toEqual([
      { id: 'collections', title: '请求集合', description: '不含密钥', direction: 'both' },
      { id: 'history', title: '历史', direction: 'export' }
    ])
    expect(parsePluginDataTransferDeclarations([])).toEqual([])
  })

  it.each([
    ['非数组', {}],
    ['超过 32 项', Array.from({ length: 33 }, (_, i) => ({ id: `d${i}`, title: 'x' }))],
    ['未知字段', [{ id: 'a', title: 'A', extra: true }]],
    ['非法 id', [{ id: 'bad id', title: 'A' }]],
    ['重复 id', [{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }]],
    ['缺少标题', [{ id: 'a', title: '  ' }]],
    ['非法方向', [{ id: 'a', title: 'A', direction: 'upload' }]],
    ['过长描述', [{ id: 'a', title: 'A', description: 'x'.repeat(501) }]]
  ])('拒绝非法声明：%s', (_name, raw) => {
    expect(() => parsePluginDataTransferDeclarations(raw)).toThrow()
  })
})

const basePackage = {
  kind: 'plugin-data',
  version: 1,
  pluginId: 'api-client',
  pluginVersion: '1.2.0',
  exportedAt: 1767225600000,
  datasets: [{ id: 'collections', title: '请求集合', itemCount: 2, data: { items: [1, 2] } }]
}

describe('parsePluginDataPackage', () => {
  it('保留合法信封与数据集内容', () => {
    expect(parsePluginDataPackage(basePackage)).toEqual(basePackage)
    expect(parsePluginDataPackage({ ...basePackage, datasets: [{ id: 'empty', data: null }] }).datasets[0])
      .toEqual({ id: 'empty', data: null })
  })

  it.each([
    ['非对象', null],
    ['错误的 kind', { ...basePackage, kind: 'other' }],
    ['版本不支持', { ...basePackage, version: 2 }],
    ['非法插件 id', { ...basePackage, pluginId: '../x' }],
    ['缺少导出时间', { ...basePackage, exportedAt: undefined }],
    ['空数据集', { ...basePackage, datasets: [] }],
    ['未知顶层字段', { ...basePackage, extra: 1 }],
    ['重复数据集', { ...basePackage, datasets: [basePackage.datasets[0], basePackage.datasets[0]] }],
    ['缺少 data', { ...basePackage, datasets: [{ id: 'a' }] }],
    ['负数条数', { ...basePackage, datasets: [{ id: 'a', itemCount: -1, data: 1 }] }],
    ['未知数据集字段', { ...basePackage, datasets: [{ id: 'a', data: 1, extra: true }] }]
  ])('拒绝非法数据包：%s', (_name, raw) => {
    expect(() => parsePluginDataPackage(raw)).toThrow()
  })
})
