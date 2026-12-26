/** 防回归：外部文件拖入只上传普通文件；目录不能被当成零字节文件，内部拖动不能触发上传。 */
import { describe, expect, it, vi } from 'vitest'
import { collectUploadDrop, isUploadFileDrag, uploadDropDirectory } from './file-upload-drop'

function transfer(items: { file: File | null; directory?: boolean; kind?: string }[]): DataTransfer {
  return {
    types: ['Files'],
    items: items.map(({ file, directory, kind }) => ({
      kind: kind ?? 'file',
      getAsFile: () => file,
      webkitGetAsEntry: () => directory === undefined ? null : { isDirectory: directory }
    })),
    files: items.flatMap(({ file }) => file ? [file] : [])
  } as unknown as DataTransfer
}
const file = (name: string): File => ({ name, size: 0, type: '' }) as File

describe('文件树拖拽上传', () => {
  it('只接 Files，不接文字或内部条目拖动', () => {
    expect(isUploadFileDrag({ types: ['Files'] })).toBe(true)
    expect(isUploadFileDrag({ types: ['text/plain'] })).toBe(false)
    expect(isUploadFileDrag({ types: ['application/x-fizz-files'] })).toBe(false)
  })

  it('同步提取多个文件并保留零字节文件，不混入目录与文字条目', () => {
    const a = file('empty.txt')
    const b = file('b.pdf')
    const data = transfer([
      { file: null, kind: 'string' },
      { file: file('folder'), directory: true },
      { file: a, directory: false },
      { file: b }
    ])
    expect(collectUploadDrop(data)).toEqual({ files: [a, b], directories: 1 })
  })

  it('items 不可用时回落 files，不会异步读取已失效的 DataTransfer', () => {
    const a = file('a.txt')
    const data = transfer([])
    Object.assign(data, { files: [a] })
    expect(collectUploadDrop(data)).toEqual({ files: [a], directories: 0 })
    const getAsFile = vi.fn(() => a)
    Object.assign(data, { items: [{ kind: 'file', getAsFile }] })
    expect(collectUploadDrop(data).files).toEqual([a])
    expect(getAsFile).toHaveBeenCalledOnce()
  })

  it('放到文件夹用自身目录，文件行用父目录，空白处用根目录且不受选中项影响', () => {
    expect(uploadDropDirectory({ path: 'src/deep', type: 'dir' })).toBe('src/deep')
    expect(uploadDropDirectory({ path: 'src/a.ts', type: 'file' })).toBe('src')
    expect(uploadDropDirectory({ path: 'a.ts', type: 'file' })).toBe('')
    expect(uploadDropDirectory(null)).toBe('')
  })
})
