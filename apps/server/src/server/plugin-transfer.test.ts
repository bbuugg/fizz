/** 防回归：插件数据导入导出只在当前插件作用域内工作；单个数据集失败不拖垮其余数据集。 */
import { Buffer } from 'node:buffer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppContext, PluginDataTransferService } from '@fizz/plugin'
import type { PluginDescriptor } from '@fizz/plugin'
import { applyPluginData, exportPluginData, inspectPluginData } from './plugin-transfer'

const mocks = vi.hoisted(() => ({
  discover: vi.fn(),
  runtime: vi.fn()
}))
vi.mock('./plugin-roots', () => ({ discoverServerPlugins: mocks.discover }))
vi.mock('./plugin-runtime', () => ({ getPluginRuntime: mocks.runtime }))

const declarations = [
  { id: 'items', title: '条目', direction: 'both' as const },
  { id: 'history', title: '历史', direction: 'export' as const },
  { id: 'imports', title: '导入项', direction: 'import' as const },
  { id: 'bad', title: '坏数据', direction: 'both' as const }
]
const descriptor = {
  id: 'demo',
  name: 'Demo',
  enabled: true,
  manifest: { id: 'demo', name: 'Demo', version: '1.2.0', dataTransfer: declarations }
} as unknown as PluginDescriptor

function packageOf(datasets: unknown[], pluginId = 'demo'): string {
  return Buffer.from(JSON.stringify({
    kind: 'plugin-data',
    version: 1,
    pluginId,
    pluginVersion: '1.2.0',
    exportedAt: 1767225600000,
    datasets
  }), 'utf8').toString('base64')
}

let service: PluginDataTransferService

beforeEach(() => {
  vi.clearAllMocks()
  mocks.discover.mockResolvedValue([descriptor])
  const root = createAppContext()
  service = new PluginDataTransferService(root, declarations)
  mocks.runtime.mockResolvedValue({ dataTransfer: service })
})

describe('exportPluginData', () => {
  it('把选中的数据集打成单文件 JSON 信封并回报元信息', async () => {
    service.provide('items', {
      export: async () => ({ data: { list: [1, 2] }, itemCount: 2, summary: '两条' })
    })
    const result = await exportPluginData('demo', ['items'])
    expect(result.fileName).toMatch(/^fizz-demo-data-\d{8}-\d{4}\.json$/)
    expect(result.mime).toBe('application/json')
    expect(result.datasets).toEqual([{ id: 'items', title: '条目', itemCount: 2, summary: '两条' }])
    const parsed = JSON.parse(Buffer.from(result.dataBase64, 'base64').toString('utf8'))
    expect(parsed).toMatchObject({
      kind: 'plugin-data',
      version: 1,
      pluginId: 'demo',
      pluginVersion: '1.2.0',
      exportedAt: result.exportedAt,
      datasets: [{ id: 'items', title: '条目', itemCount: 2, summary: '两条', data: { list: [1, 2] } }]
    })
  })

  it('停用插件、未声明/未注册/方向不符的数据集都拒绝导出', async () => {
    mocks.discover.mockResolvedValueOnce([{ ...descriptor, enabled: false } as PluginDescriptor])
    await expect(exportPluginData('demo', ['items'])).rejects.toThrow('已停用')
    expect(mocks.runtime).not.toHaveBeenCalled()
    await expect(exportPluginData('demo', ['imports'])).rejects.toThrow('只支持导入')
    await expect(exportPluginData('demo', ['missing'])).rejects.toThrow('未在这个插件中声明')
    await expect(exportPluginData('demo', ['items'])).rejects.toThrow('没有注册导出处理')
  })

  it('导出处理器返回非法结果时拒绝', async () => {
    service.provide('items', { export: async () => ({ itemCount: 1 } as never) })
    await expect(exportPluginData('demo', ['items'])).rejects.toThrow('缺少 data')
    service.provide('bad', { export: async () => ({ data: 1, itemCount: -1 }) })
    await expect(exportPluginData('demo', ['bad'])).rejects.toThrow('itemCount')
  })
})

describe('inspectPluginData', () => {
  it('只解析信封、不挂载插件，并拒绝跨插件数据包', async () => {
    const b64 = packageOf([{ id: 'items', title: '条目', itemCount: 2, data: [1, 2] }])
    const result = await inspectPluginData('demo', b64)
    expect(result).toEqual({
      pluginId: 'demo',
      pluginVersion: '1.2.0',
      exportedAt: 1767225600000,
      datasets: [{ id: 'items', title: '条目', itemCount: 2 }]
    })
    expect(mocks.runtime).not.toHaveBeenCalled()
    await expect(inspectPluginData('demo', packageOf([{ id: 'items', data: 1 }], 'other')))
      .rejects.toThrow('不能导入到当前插件')
    await expect(inspectPluginData('demo', Buffer.from('not json', 'utf8').toString('base64')))
      .rejects.toThrow('不是合法 JSON')
  })
})

describe('applyPluginData', () => {
  it('回传导入上下文，并隔离单个数据集失败', async () => {
    const importItems = vi.fn(() => ({ added: 2, updated: 1 }))
    service.provide('items', { import: importItems })
    service.provide('bad', { import: () => { throw new Error('boom') } })
    service.provide('imports', { import: () => ({ message: 'done' }) })
    const b64 = packageOf([
      { id: 'items', data: [1, 2] },
      { id: 'bad', data: 1 },
      { id: 'imports', data: {} }
    ])
    const result = await applyPluginData('demo', b64, ['items', 'bad', 'imports'])
    expect(result.results).toEqual([
      { id: 'items', title: '条目', added: 2, updated: 1 },
      { id: 'bad', title: '坏数据', error: 'boom' },
      { id: 'imports', title: '导入项', message: 'done' }
    ])
    expect(importItems).toHaveBeenCalledWith([1, 2], {
      pluginId: 'demo',
      datasetId: 'items',
      packageVersion: 1,
      pluginVersion: '1.2.0',
      exportedAt: 1767225600000
    })
  })

  it('拒绝未声明、方向不符或数据包里缺失的数据集', async () => {
    const b64 = packageOf([{ id: 'history', data: 1 }])
    await expect(applyPluginData('demo', b64, ['history'])).rejects.toThrow('只支持导出')
    await expect(applyPluginData('demo', b64, ['items'])).rejects.toThrow('数据包里没有数据集')
    await expect(applyPluginData('demo', packageOf([{ id: 'items', data: 1 }], 'other'), ['items']))
      .rejects.toThrow('不能导入到当前插件')
  })
})
