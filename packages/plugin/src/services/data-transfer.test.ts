/** 防回归：插件只能注册已声明且方向一致的数据集处理器；导出/导入可独立提供并随 disposer 回收。 */
import { describe, expect, it, vi } from 'vitest'
import { createAppContext } from '../context'
import { PluginDataTransferService } from './data-transfer'

function setup() {
  const root = createAppContext()
  const declarations = [
    { id: 'items', title: '条目', direction: 'both' as const },
    { id: 'history', title: '历史', direction: 'export' as const },
    { id: 'imports', title: '导入项', direction: 'import' as const }
  ]
  const service = new PluginDataTransferService(root, declarations)
  root.set('dataTransfer', service)
  return { root, service }
}

describe('PluginDataTransferService', () => {
  it('只允许注册声明过的 id，且方向必须与声明一致', () => {
    const { service } = setup()
    expect(() => service.provide('missing', { export: () => ({ data: null }) })).toThrow('未在 plugin.json')
    expect(() => service.provide('history', { import: () => ({}) })).toThrow('只导出')
    expect(() => service.provide('imports', { export: () => ({ data: null }) })).toThrow('只导入')
    expect(() => service.provide('items', {})).toThrow('至少需要提供')
    expect(() => service.provide('items', { export: () => ({ data: null }), extra: true } as never)).toThrow('未知字段')
  })

  it('拒绝重复注册并支持回收', () => {
    const { service } = setup()
    const dispose = service.provide('items', { export: () => ({ data: 1 }) })
    expect(() => service.provide('items', { import: () => ({}) })).toThrow('重复注册')
    expect(service.list()).toEqual([{ id: 'items', canExport: true, canImport: false }])
    dispose()
    expect(service.canExport('items')).toBe(false)
    expect(service.list()).toEqual([])
  })

  it('分别调用 export / import 处理器并传递导入上下文', async () => {
    const { service } = setup()
    const importHandler = vi.fn(() => ({ added: 2, skipped: 1 }))
    service.provide('items', {
      export: async () => ({ data: { list: [1, 2] }, itemCount: 2 }),
      import: importHandler
    })
    service.provide('imports', { import: () => undefined })
    expect(await service.exportDataset('items')).toEqual({ data: { list: [1, 2] }, itemCount: 2 })
    const context = {
      pluginId: 'demo',
      datasetId: 'items',
      packageVersion: 1,
      pluginVersion: '1.0.0',
      exportedAt: 123
    }
    expect(await service.importDataset('items', { list: [1, 2] }, context)).toEqual({ added: 2, skipped: 1 })
    expect(importHandler).toHaveBeenCalledWith({ list: [1, 2] }, context)
    await expect(service.exportDataset('history')).rejects.toThrow('没有注册导出处理')
    await expect(service.importDataset('history', {}, context)).rejects.toThrow('没有注册导入处理')
  })
})
