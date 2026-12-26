/** 防止回收站把断链显示成普通文件，或跨盘搬运改写相对链接的目标。 */
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { deleteTrashItem, listTrash, moveToTrash, restoreFromTrash } from './trash'

const fs = vi.hoisted(() => ({
  mkdir: vi.fn(), lstat: vi.fn(), rename: vi.fn(), cp: vi.fn(), rm: vi.fn(),
  writeFile: vi.fn(), readFile: vi.fn(), readdir: vi.fn()
}))
vi.mock('node:fs', () => ({ promises: fs }))
vi.mock('./paths', () => ({ trashRoot: () => '/trash', isInsideTrash: () => false, baseNameOf: () => 'alias' }))

describe('文件管理器回收站', () => {
  it('不跟随目标，跨盘移入与还原都保留链接原文', async () => {
    fs.lstat.mockResolvedValueOnce({ isSymbolicLink: () => true, isDirectory: () => false, size: 10 })
      .mockRejectedValue({ code: 'ENOENT' })
    fs.rename.mockRejectedValue({ code: 'EXDEV' })
    const id = await moveToTrash('/src/alias')
    fs.readdir.mockResolvedValue([{ name: id, isDirectory: () => true }])
    fs.readFile.mockResolvedValue(fs.writeFile.mock.calls[0][1])
    expect(await listTrash()).toMatchObject([{ id, isLink: true, isDir: false }])
    expect(await restoreFromTrash(id)).toBe('/src/alias')
    const payload = join('/trash', id, 'data', 'alias')
    const options = expect.objectContaining({ verbatimSymlinks: true, force: false })
    expect(fs.cp).toHaveBeenCalledWith('/src/alias', payload, options)
    expect(fs.cp).toHaveBeenCalledWith(payload, '/src/alias', options)
  })
  it('彻底删除只清理对应的回收站目录', async () => {
    fs.rm.mockClear()
    await deleteTrashItem('one')
    expect(fs.rm).toHaveBeenCalledTimes(1)
    expect(fs.rm).toHaveBeenCalledWith(join('/trash', 'one'), { recursive: true, force: true })
  })
})
