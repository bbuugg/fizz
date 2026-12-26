/** 防回归：SFTP 修改时间秒转毫秒；另存为使用远端独占创建，不覆盖已有文件。 */
import { EventEmitter } from 'node:events'
import { Writable } from 'node:stream'
import type { SFTPWrapper, Stats } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ connect: vi.fn(), resolveHost: vi.fn() }))
vi.mock('./connect', () => ({ connectWithJumps: mocks.connect }))
vi.mock('../state', () => ({ domain: { resolveSshHost: mocks.resolveHost } }))
vi.mock('@fizz/workspace', () => ({ appLog: { info: vi.fn(), error: vi.fn() } }))

import { sftpService } from './sftp'

describe('SFTP 文件列表修改时间', () => {
  const readdir = vi.fn()
  const stat = vi.fn()
  const unlink = vi.fn()
  const lstat = vi.fn()
  const createWriteStream = vi.fn()

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.resolveHost.mockReturnValue({ username: 'u', host: 'example.com' })
    const client = Object.assign(new EventEmitter(), {
      sftp: (cb: (err: Error | undefined, sftp: SFTPWrapper) => void) => {
        cb(undefined, { readdir, lstat, stat, unlink, createWriteStream } as unknown as SFTPWrapper)
      }
    })
    mocks.connect.mockResolvedValue({ client, dispose: vi.fn() })
    readdir.mockImplementation((_path: string, cb: (err: Error | undefined, items: unknown[]) => void) => {
      cb(undefined, [{ filename: 'file.txt', longname: '' }])
    })
  })

  afterEach(() => { sftpService.closeAll() })

  it('另存为用 wx 创建；冲突映射成 EEXIST，保留原文件', async () => {
    const files = new Map<string, string>([['/srv/.env', 'original']])
    createWriteStream.mockImplementation((path: string, { flags }: { flags: string }) => new Writable({
      construct(callback) {
        if (flags === 'wx' && files.has(path)) callback(Object.assign(new Error('Failure'), { code: 4 }))
        else { files.set(path, ''); callback() }
      },
      write(chunk: Buffer, _encoding, callback) { files.set(path, files.get(path)! + chunk.toString()); callback() }
    }))
    lstat.mockImplementation((path: string, cb: (error: Error | null, stat?: object) => void) =>
      files.has(path) ? cb(null, {}) : cb(Object.assign(new Error('missing'), { code: 2 })))
    await expect(sftpService.writeBuffer('host', '/srv/.env', 'new', { createParents: false, exclusive: true })).rejects.toMatchObject({ code: 'EEXIST' })
    expect(files.get('/srv/.env')).toBe('original')
    await sftpService.writeBuffer('host', '/srv/new.txt', 'created', { createParents: false, exclusive: true, atomic: true })
    expect(files.get('/srv/new.txt')).toBe('created')
    expect(createWriteStream).toHaveBeenLastCalledWith('/srv/new.txt', { flags: 'wx' })
  })

  it.each([false, true])('文件和目录都将秒转换成毫秒（isDir=%s）', async (isDir) => {
    const millis = Date.parse('2026-12-12T08:30:00Z')
    lstat.mockImplementation((_path: string, cb: (err: Error | undefined, stat: Partial<Stats>) => void) => {
      cb(undefined, {
        mtime: millis / 1000, size: 123,
        isDirectory: () => isDir, isSymbolicLink: () => false
      })
    })

    const [entry] = await sftpService.list('host', '/srv')
    expect(entry).toMatchObject({ path: '/srv/file.txt', isDir, mtime: millis })
    expect(new Date(entry!.mtime).getUTCFullYear()).toBe(2026)
  })

  it.each([undefined, 0])('服务端未提供时间时保留未知值 0（mtime=%s）', async (mtime) => {
    lstat.mockImplementation((_path: string, cb: (err: Error | undefined, stat: unknown) => void) => {
      cb(undefined, { mtime, size: 0, isDirectory: () => false, isSymbolicLink: () => false })
    })
    expect((await sftpService.list('host', '/srv'))[0]?.mtime).toBe(0)
  })

  it('目录链接显示文件夹角标，但递归下载不能把它当成真实子目录', async () => {
    lstat.mockImplementation((_path, cb) => cb(null, { isDirectory: () => false, isSymbolicLink: () => true }))
    stat.mockImplementation((_path, cb) => cb(null, { isDirectory: () => true }))
    const [entry] = await sftpService.list('host', '/srv', true)
    expect(entry).toMatchObject({ isDir: false, isSymlink: true, linkInfo: { state: 'ok', isDir: true } })
  })

  it('SFTP 面板和远端工作区删除目录软链接时只 unlink，不遍历目标', async () => {
    lstat.mockImplementation((_path, cb) => cb(null, { isDirectory: () => false, isSymbolicLink: () => true }))
    unlink.mockImplementation((_path, cb) => cb(null))
    await sftpService.remove('host', '/srv/alias')
    await sftpService.removePath('host', '/srv/alias', { recursive: true })
    expect(unlink).toHaveBeenCalledTimes(2)
    expect(unlink).toHaveBeenCalledWith('/srv/alias', expect.any(Function))
    expect(readdir).not.toHaveBeenCalled()
  })

  it('单条属性查询失败仍返回条目，不伪造修改时间', async () => {
    lstat.mockImplementation((_path: string, cb: (err: Error) => void) => cb(new Error('denied')))
    expect(await sftpService.list('host', '/srv')).toEqual([
      { name: 'file.txt', path: '/srv/file.txt', isDir: false, size: 0, mtime: 0 }
    ])
  })
})
