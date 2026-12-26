/** 防止快捷方式误读命令参数，以及工作区链接越界、循环和断链状态混淆。 */
import { posix } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
import { inspectLink, localLinkMetadata, shortcutTarget } from './links'

function backend(target: string | Error) {
  return {
    root: '/ws', kind: 'remote', dirname: posix.dirname, basename: posix.basename,
    realpath: vi.fn(async (p: string) => {
      if (p !== '/ws/sub/ref') return p
      if (target instanceof Error) throw target
      return target
    }),
    stat: vi.fn(async () => ({ type: 'dir', size: 0 })), readFile: vi.fn()
  } as unknown as WorkspaceBackend
}

function shellLink(flags: number, size: number) {
  const buf = Buffer.alloc(76 + size)
  buf.writeUInt32LE(76)
  Buffer.from('0114020000000000c000000000000046', 'hex').copy(buf, 4)
  buf.writeUInt32LE(flags, 20)
  return buf
}

describe('快捷方式的非本地目标', () => {
  it('取环境变量块的 Unicode 原文，不展开环境变量、不把参数当成目标', async () => {
    const buf = shellLink(0x2a0, 4 + 788)
    buf.writeUInt16LE(1, 76)
    buf.write('x', 78, 'utf16le')
    buf.writeUInt32LE(788, 80)
    buf.writeUInt32LE(0xa0000001, 84)
    const target = '%USERPROFILE%\\文档'
    buf.write(target, 348, 'utf16le')
    const b = backend('/ws')
    vi.mocked(b.readFile).mockResolvedValue(buf)
    vi.mocked(b.stat).mockResolvedValue({ type: 'file', size: buf.length, mtimeMs: 0 })
    expect(await inspectLink(b, '/ws/a.lnk', 'lnk', false)).toEqual({ state: 'unverified', target })
    expect(b.stat).toHaveBeenCalledTimes(1)
    expect(shortcutTarget(buf.subarray(0, -1), 'lnk')).toBeUndefined()
  })
  it('从网络 LinkInfo 提取共享名及后缀，拒绝越界网络结构', () => {
    const buf = shellLink(2, 88)
    buf.writeUInt32LE(88, 76)
    buf.writeUInt32LE(28, 80)
    buf.writeUInt32LE(2, 84)
    buf.writeUInt32LE(28, 96)
    buf.writeUInt32LE(72, 100)
    buf.writeUInt32LE(44, 104)
    buf.writeUInt32LE(20, 112)
    buf.write('\\\\host\\share', 124)
    buf.write('file.txt', 148)
    expect(shortcutTarget(buf, 'lnk')).toBe('\\\\host\\share\\file.txt')
    buf.writeUInt32LE(1000, 104)
    expect(shortcutTarget(buf, 'lnk')).toBeUndefined()
  })
  it('识别独立的 Shell 根对象 GUID，不把子对象误认成根', () => {
    const buf = shellLink(1, 24)
    buf.writeUInt16LE(22, 76)
    buf.writeUInt16LE(20, 78)
    buf[80] = 0x1f
    Buffer.from('e04fd020ea3a6910a2d808002b30309d', 'hex').copy(buf, 82)
    expect(shortcutTarget(buf, 'lnk')).toBe('::{20d04fe0-3aea-1069-a2d8-08002b30309d}')
    buf.writeUInt16LE(5, 98)
    expect(shortcutTarget(buf, 'lnk')).toBeUndefined()
  })
})

describe('链接详情', () => {
  it('只对有多个名字的普通文件报告硬链接数', async () => {
    const file = { nlink: 3, isFile: () => true, isSymbolicLink: () => false }
    expect(await localLinkMetadata('file', file)).toEqual({ nlink: 3 })
    expect(await localLinkMetadata('dir', { ...file, isFile: () => false })).toEqual({})
    expect(await localLinkMetadata('single', { ...file, nlink: 1 })).toEqual({})
  })
  it('目录链接保留工作区相对目标，禁止展开祖先和根外目标', async () => {
    expect(await inspectLink(backend('/ws/data'), '/ws/sub/ref', 'symlink', true)).toMatchObject({ state: 'ok', path: 'data', isDir: true })
    expect(await inspectLink(backend('/ws'), '/ws/sub/ref', 'symlink', true)).toMatchObject({ state: 'loop' })
    const b = backend('/ws-other/data')
    expect(await inspectLink(b, '/ws/sub/ref', 'symlink', true)).toEqual({ state: 'outside' })
    expect(b.stat).not.toHaveBeenCalled()
  })
  it.each([['ENOENT', 'missing'], ['EACCES', 'denied'], ['ELOOP', 'loop'], [2, 'missing'], [3, 'denied']])('区分错误 %s', async (code, state) => {
    expect(await inspectLink(backend(Object.assign(new Error(), { code })), '/ws/sub/ref', 'symlink', true)).toMatchObject({ state })
  })
  it('只读网络快捷方式的 HTTP(S) 目标，不读取图标或运行其他协议', () => {
    expect(shortcutTarget(Buffer.from('\ufeff[InternetShortcut]\r\nURL=https://example.org/a\r\nIconFile=x', 'utf16le'), 'url')).toBe('https://example.org/a')
    expect(shortcutTarget(Buffer.from('[InternetShortcut]\nURL=file:///test'), 'url')).toBeUndefined()
  })
  it('解析本地 LinkInfo 的 Unicode 路径，损坏的偏移量不允许读取后续数据', () => {
    const text = Buffer.from('C:\\项目\\文件.txt\0', 'utf16le')
    const buf = Buffer.alloc(76 + 36 + text.length + 2)
    buf.writeUInt32LE(76)
    Buffer.from('0114020000000000c000000000000046', 'hex').copy(buf, 4)
    buf.writeUInt32LE(2, 20)
    buf.writeUInt32LE(buf.length - 76, 76)
    buf.writeUInt32LE(36, 80)
    buf.writeUInt32LE(1, 84)
    buf.writeUInt32LE(36, 104)
    buf.writeUInt32LE(36 + text.length, 108)
    text.copy(buf, 112)
    expect(shortcutTarget(buf, 'lnk')).toBe('C:\\项目\\文件.txt')
    buf.writeUInt32LE(0xffffffff, 104)
    expect(shortcutTarget(buf, 'lnk')).toBeUndefined()
  })
  it('远端无权限错误保留原始类别，断链可复制原路径但没有可打开路径', async () => {
    const b = backend(new Error('SFTP', { cause: { code: 3 } }))
    b.readlink = async () => '../target'
    expect(await inspectLink(b, '/ws/sub/ref', 'symlink', true)).toEqual({ state: 'denied', target: '../target' })
  })
  it('解析 Unicode 相对路径，忽略其后的参数和截断的数据', () => {
    const path = '.\\项目'
    const buf = Buffer.alloc(78 + path.length * 2 + 20)
    buf.writeUInt32LE(76)
    Buffer.from('0114020000000000c000000000000046', 'hex').copy(buf, 4)
    buf.writeUInt32LE(0xa8, 20)
    buf.writeUInt16LE(path.length, 76)
    buf.write(path, 78, 'utf16le')
    expect(shortcutTarget(buf, 'lnk')).toBe(path)
    expect(shortcutTarget(buf.subarray(0, 79), 'lnk')).toBeUndefined()
  })
})
