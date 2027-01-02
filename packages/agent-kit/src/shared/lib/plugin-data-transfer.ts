/**
 * 插件数据导入导出的纯逻辑：数据集筛选与结果摘要（不依赖 React / DOM，便于单测）。
 */
import type { PluginDataImportResultItem, PluginDataTransferDeclaration } from '@fizz/plugin/plugin-data'

export interface ImportResultLabels {
  added: string
  updated: string
  skipped: string
  done: string
}

const DEFAULT_IMPORT_LABELS: ImportResultLabels = {
  added: '新增',
  updated: '覆盖',
  skipped: '跳过',
  done: '已完成'
}

/** 当前插件允许导入的数据集 id（direction 为 both / import） */
export function importableDatasetIds(
  declarations: readonly PluginDataTransferDeclaration[]
): Set<string> {
  return new Set(declarations.filter((item) => item.direction !== 'export').map((item) => item.id))
}

/** 把导入结果拼成一行摘要（无统计时退回「已完成」/ message / error） */
export function summarizeImportResult(
  item: PluginDataImportResultItem,
  labels: ImportResultLabels = DEFAULT_IMPORT_LABELS
): string {
  if (item.error) return item.error
  const parts: string[] = []
  if (item.added !== undefined) parts.push(`${labels.added} ${item.added}`)
  if (item.updated !== undefined) parts.push(`${labels.updated} ${item.updated}`)
  if (item.skipped !== undefined) parts.push(`${labels.skipped} ${item.skipped}`)
  const prefix = parts.length ? parts.join(' / ') : item.message ? '' : labels.done
  return prefix && item.message ? `${prefix}（${item.message}）` : prefix || item.message || ''
}
