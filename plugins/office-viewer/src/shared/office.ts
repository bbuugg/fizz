/** 预览资源上限与纯数据转换。所有公式只读已有缓存值，不执行宏或计算公式。 */
import { unzipSync } from 'fflate'

export type OfficeFormat = 'docx' | 'xlsx' | 'pptx'
export const MAX_FILE_BYTES = 25 * 1024 * 1024
export const MAX_EXPANDED_BYTES = 100 * 1024 * 1024
export const MAX_ZIP_ENTRIES = 4000
export const SHEET_PAGE_ROWS = 100
export const MAX_SHEET_ROWS = 10000
export const MAX_SHEET_COLUMNS = 100

export function officeFormat(name: string): OfficeFormat | null {
  const base = name.split(/[\\/]/).pop() ?? ''
  const ext = base.includes('.') ? base.split('.').pop()?.toLowerCase() : undefined
  return ext === 'docx' || ext === 'xlsx' || ext === 'pptx' ? ext : null
}

/** 只读 ZIP 目录，不解压正文；先挡压缩炸弹、伪装扩展名和明显损坏的文件。 */
export function validateOfficeArchive(bytes: Uint8Array, format: OfficeFormat): void {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('limit.file')
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('error.archive')
  let total = 0
  let count = 0
  let main = false
  const expected = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }[format]
  try {
    unzipSync(bytes, { filter(entry) {
      total += entry.originalSize
      count++
      if (total > MAX_EXPANDED_BYTES || count > MAX_ZIP_ENTRIES) throw new Error('limit.archive')
      if (entry.name === expected) main = true
      return false
    } })
  } catch (error) {
    if (error instanceof Error && error.message === 'limit.archive') throw error
    throw new Error('error.archive')
  }
  if (!main) throw new Error('error.archive')
}

/** 不把超链接 / 富文本当 HTML；公式只显示缓存结果，无缓存时明确显示原公式。 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().replace('T', ' ').replace(/\.000Z$/, '') : ''
  if (typeof value !== 'object') return ''
  const item = value as Record<string, unknown>
  if (Array.isArray(item.richText)) return item.richText.map((part) => typeof part?.text === 'string' ? part.text : '').join('')
  if ('result' in item) return cellText(item.result)
  if (typeof item.formula === 'string') return `=${item.formula}`
  if (typeof item.sharedFormula === 'string') return `=${item.sharedFormula}`
  if (typeof item.text === 'string') return item.text
  if (typeof item.error === 'string') return item.error
  return ''
}

export function columnName(index: number): string {
  let name = ''
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name
  return name
}

export function safeColor(argb: unknown): string | undefined {
  return typeof argb === 'string' && /^(?:[0-9a-f]{2})?[0-9a-f]{6}$/i.test(argb) ? `#${argb.slice(-6)}` : undefined
}
