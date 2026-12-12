/** 防回归：ssh2 的 mtime 是 Unix 秒，文件列表契约要求毫秒，不能直接当 Date 输入显示成 1970 年。 */
import { EventEmitter } from 'node:events'
import type { SFTPWrapper, Stats } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ connect: vi.fn(), resolveHost: vi.fn() }))
vi.mock('./connect', () => ({ connectWithJumps: mocks.connect }))
vi.mock('../state', () => ({ domain: { resolveSshHost: mocks.resolveHost } }))
vi.mock('@fizz/workspace', () => ({ appLog: { info: vi.fn(), error: vi.fn() } }))

import { sftpService } from './sftp'

describe('SFTP 文件列表修改时间', () => {
  const readdir = vi.fn()
  const lstat = vi.fn()

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.resolveHost.mockReturnValue({ username: 'u', host: 'example.com' })
    const client = Object.assign(new EventEmitter(), {
      sftp: (cb: (err: Error | undefined, sftp: SFTPWrapper) => void) => {
        cb(undefined, { readdir, lstat } as unknown as SFTPWrapper)
      }
    })
    mocks.connect.mockResolvedValue({ client, dispose: vi.fn() })
    readdir.mockImplementation((_path: string, cb: (err: Error | undefined, items: unknown[]) => void) => {
      cb(undefined, [{ filename: 'file.txt', longname: '' }])
    })
  })

  afterEach(() => { sftpService.closeAll() })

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

  it('单条属性查询失败仍返回条目，不伪造修改时间', async () => {
    lstat.mockImplementation((_path: string, cb: (err: Error) => void) => cb(new Error('denied')))
    expect(await sftpService.list('host', '/srv')).toEqual([
      { name: 'file.txt', path: '/srv/file.txt', isDir: false, size: 0, mtime: 0 }
    ])
  })
})
