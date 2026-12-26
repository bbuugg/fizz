/** 防止格式误识别、压缩体积失控、公式 / 富文本作为 HTML 处理等预览回归。 */
import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { cellText, columnName, MAX_EXPANDED_BYTES, MAX_FILE_BYTES, officeFormat, safeColor, validateOfficeArchive } from './office'

const archive = (name: string) => zipSync({ [name]: strToU8('<test/>') })
describe('Office preview data guards', () => {
  it('supports only modern formats, case-insensitively and across path separators', () => {
    expect(officeFormat('/docs/Test.DOCX')).toBe('docx')
    expect(officeFormat('C:\\files\\test.XLSX')).toBe('xlsx')
    expect(officeFormat('test.pptx')).toBe('pptx')
    for (const name of ['test.doc', 'test.xls', 'test.ppt', 'test.xlsm', 'test.xlsx.exe', 'xlsx']) expect(officeFormat(name)).toBeNull()
  })
  it('checks OOXML entries against the declared format', () => {
    expect(() => validateOfficeArchive(archive('word/document.xml'), 'docx')).not.toThrow()
    expect(() => validateOfficeArchive(archive('xl/workbook.xml'), 'xlsx')).not.toThrow()
    expect(() => validateOfficeArchive(archive('ppt/presentation.xml'), 'pptx')).not.toThrow()
    expect(() => validateOfficeArchive(archive('xl/workbook.xml'), 'docx')).toThrow('error.archive')
    expect(() => validateOfficeArchive(strToU8('not a zip'), 'docx')).toThrow('error.archive')
    expect(() => validateOfficeArchive(new Uint8Array([0x50, 0x4b, 0, 0]), 'docx')).toThrow('error.archive')
  })
  it('rejects oversized files before parsing', () => {
    expect(() => validateOfficeArchive(new Uint8Array(MAX_FILE_BYTES + 1), 'docx')).toThrow('limit.file')
  })
  it('checks expansion limits using ZIP metadata without allocating the expanded document', () => {
    const bytes = zipSync({ 'word/document.xml': strToU8('<test/>') }, { level: 0 })
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let i = 0; i <= bytes.length - 28; i++) {
      if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, MAX_EXPANDED_BYTES + 1, true)
    }
    expect(() => validateOfficeArchive(bytes, 'docx')).toThrow('limit.archive')
  })
  it('rejects too many ZIP entries', () => {
    const entries: Record<string, Uint8Array> = { 'word/document.xml': strToU8('<a/>') }
    for (let i = 0; i < 4000; i++) entries[`word/${i}`] = new Uint8Array()
    expect(() => validateOfficeArchive(zipSync(entries), 'docx')).toThrow('limit.archive')
  })
  it('treats rich text and hyperlinks as plain text and never evaluates formulas', () => {
    expect(cellText({ richText: [{ text: '<img onerror=alert(1)>' }, { text: 'text' }] })).toBe('<img onerror=alert(1)>text')
    expect(cellText({ hyperlink: 'javascript:alert(1)', text: 'label' })).toBe('label')
    expect(cellText({ formula: '1+2', result: 3 })).toBe('3')
    expect(cellText({ formula: '1+2' })).toBe('=1+2')
    expect(cellText({ formula: '1+2', result: 0 })).toBe('0')
    expect(cellText({ error: '#REF!' })).toBe('#REF!')
    expect(cellText(null)).toBe('')
    expect(cellText(new Date('2026-01-01T00:00:00Z'))).toBe('2026-01-01 00:00:00')
    expect(cellText({})).toBe('')
  })
  it('only allows hexadecimal spreadsheet colors and generates column labels', () => {
    expect(safeColor('FFaabbcc')).toBe('#aabbcc')
    expect(safeColor('aabbcc')).toBe('#aabbcc')
    expect(safeColor('red; background:url(https://example.com)')).toBeUndefined()
    expect([1, 26, 27, 100].map(columnName)).toEqual(['A', 'Z', 'AA', 'CV'])
  })
})
