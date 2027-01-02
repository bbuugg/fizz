/** 防回归：复合后缀优先，格式切换不留下 .tar.gz.zip，单流文件保留原始文件扩展名。 */
import { expect, it } from 'vitest'
import { fmArchiveBaseName, fmArchiveFileName, fmArchiveFormat } from './archive'

it('识别复合扩展名及常见别名，移除完整归档后缀', () => {
  expect(fmArchiveFormat('BACKUP.TAR.GZ')).toBe('tar.gz')
  expect(fmArchiveFormat('backup.txz')).toBe('tar.xz')
  expect(fmArchiveFormat('backup.tbz')).toBe('tar.bz2')
  expect(fmArchiveBaseName('/data/backup.tar.bz2')).toBe('/data/backup')
  expect(fmArchiveBaseName('log.txt.gz')).toBe('log.txt')
  expect(fmArchiveFormat('not-a.zip.txt')).toBeNull()
})
it('已知扩展名保持原样，无扩展名才回落 ZIP', () => {
  expect(fmArchiveFileName(' backup.tar.xz ')).toBe('backup.tar.xz')
  expect(fmArchiveFileName('backup')).toBe('backup.zip')
  expect(fmArchiveFileName('')).toBe('')
})
