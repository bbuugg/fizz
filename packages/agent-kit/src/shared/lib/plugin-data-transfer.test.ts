/** 防回归：插件数据集可导入判断与导入结果摘要（纯函数，覆盖成功/部分失败/自定义标签）。 */
import { describe, expect, it } from 'vitest'
import { importableDatasetIds, summarizeImportResult } from './plugin-data-transfer'

describe('importableDatasetIds', () => {
  it('只收 direction 为 both / import 的数据集', () => {
    const ids = importableDatasetIds([
      { id: 'both', title: 'A', direction: 'both' },
      { id: 'out', title: 'B', direction: 'export' },
      { id: 'in', title: 'C', direction: 'import' }
    ])
    expect([...ids]).toEqual(['both', 'in'])
  })
})

describe('summarizeImportResult', () => {
  it('优先显示错误，其次统计、message 与完成兜底', () => {
    expect(summarizeImportResult({ id: 'a', error: 'boom' })).toBe('boom')
    expect(summarizeImportResult({ id: 'a', added: 2, updated: 1, skipped: 0 })).toBe('新增 2 / 覆盖 1 / 跳过 0')
    expect(summarizeImportResult({ id: 'a', added: 1, message: '已合并' })).toBe('新增 1（已合并）')
    expect(summarizeImportResult({ id: 'a', message: '已做' })).toBe('已做')
    expect(summarizeImportResult({ id: 'a' })).toBe('已完成')
    expect(summarizeImportResult({ id: 'a', added: 1 }, { added: 'Added', updated: 'Updated', skipped: 'Skipped', done: 'Done' }))
      .toBe('Added 1')
  })
})
