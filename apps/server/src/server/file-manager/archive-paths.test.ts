/** 防回归：拒绝路径穿越 / Windows 绝对路径 / 目标链接；限定解压按路径段而非裸前缀匹配。 */
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Writable } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ mkdir: vi.fn(), lstat: vi.fn(), open: vi.fn() }))
vi.mock('node:fs', async original => ({ ...(await original<typeof import('node:fs')>()), promises: mocks }))
import { archivePath, archiveByteLimit, ensureArchiveDirectory, extractionName, openArchiveOutput, validateExtractOptions } from './archive-paths'

beforeEach(() => vi.resetAllMocks())

it('拒绝穿越、绝对路径、盘符和 NUL，允许标准 tar 的 ./ 前缀', () => {
  expect(archivePath('./folder\\file.txt')).toBe('folder/file.txt')
  for (const path of ['../x', 'a/../../x', '/etc/x', '\\server\\share', 'C:\\x', 'C:x', 'a\0b']) {
    expect(() => archivePath(path)).toThrow()
  }
})

it('选择目录包含后代，前缀剥离仅限完整路径段且不会波及兄弟目录', () => {
  const options = { files: ['foo'], stripPrefix: 'foo' }
  expect(extractionName('foo/a/b', options)).toBe('a/b')
  expect(extractionName('foobar/a', options)).toBeNull()
  expect(extractionName('other/a', { stripPrefix: 'foo' })).toBeNull()
  expect(extractionName('foo/', options)).toBeNull()
  expect(() => validateExtractOptions({ files: [] })).toThrow()
  expect(() => validateExtractOptions({ stripPrefix: '../bad' })).toThrow()
})

it('已有目标目录的符号链接阻止写出根目录', async () => {
  mocks.mkdir.mockRejectedValue({ code: 'EEXIST' })
  mocks.lstat.mockResolvedValue({ isDirectory: () => true, isSymbolicLink: () => true })
  await expect(ensureArchiveDirectory('/dest/link')).rejects.toThrow('含链接')
  expect(mocks.open).not.toHaveBeenCalled()
})

it('目标文件为硬链接或符号链接时不打开、不截断', async () => {
  mocks.mkdir.mockResolvedValue(undefined)
  mocks.lstat.mockImplementation(async (path: string) => path.endsWith('file')
    ? { isFile: () => true, isSymbolicLink: () => false, nlink: 2 }
    : { isDirectory: () => true, isSymbolicLink: () => false })
  await expect(openArchiveOutput('/dest', 'file')).rejects.toThrow('不能覆盖链接')
  expect(mocks.open).not.toHaveBeenCalled()
})

it('按真实流量限制解压大小，而非信任归档头的大小', async () => {
  await expect(pipeline(Readable.from([Buffer.alloc(8), Buffer.alloc(8)]), archiveByteLimit(10),
    new Writable({ write(_chunk, _encoding, done) { done() } }))).rejects.toThrow('超过')
})
