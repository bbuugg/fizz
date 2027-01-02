/**
 * 防回归：SFTP 数据源递归下载不跟随链接，并保留两处远端特性 ——
 *
 * 1. ssh2 的 readdir 会把 `.` / `..` 一起返回，界面上不能出现；
 * 2. 上传文件夹时 `runUpload` 只认 `file.name`，必须按 `webkitRelativePath` 逐级建目录，
 *    否则目录结构会被拍平。
 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
import type { SshHostConfig } from '@fizz/workspace/host-types'
import { createSftpBrowserSource } from './sftp-browser-source'

const { runUpload, runDownload } = vi.hoisted(() => ({
  runUpload: vi.fn(async () => 'done'), runDownload: vi.fn(async () => 'done')
}))

vi.mock('@fizz/agent-kit/shared/lib/file-transfer/engine', () => ({
  runUpload,
  runDownload
}))

const host: SshHostConfig = {
  id: 'host-1',
  name: '测试机',
  host: '10.0.0.1',
  port: 22,
  username: 'root',
  authType: 'password',
  createdAt: 0,
  updatedAt: 0
}

function fakeApi(overrides: Partial<AgentApi> = {}): AgentApi {
  return {
    sftpList: vi.fn(async () => ({
      path: '/x',
      entries: [
        { name: '.', path: '/x/.', isDir: true, size: 0, mtime: 0 },
        { name: '..', path: '/x/..', isDir: true, size: 0, mtime: 0 },
        { name: '.env', path: '/x/.env', isDir: false, size: 3, mtime: 1, mode: 0o100600, uid: 0, gid: 0 },
        { name: 'a.txt', path: '/x/a.txt', isDir: false, size: 5, mtime: 2, mode: 0o100644, uid: 1000, gid: 1000 }
      ]
    })),
    sftpMkdir: vi.fn(async () => undefined),
    ...overrides
  } as unknown as AgentApi
}

describe('createSftpBrowserSource', () => {
  it('预览能力使用 SFTP 分片，不走下载或本地文件 API', async () => {
    const sftpDownloadChunk = vi.fn(async () => ({ dataBase64: btoa('hello'), eof: true }))
    const source = createSftpBrowserSource(host, () => fakeApi({ sftpDownloadChunk }))
    expect(await source.preview?.read('/x/a.txt', new AbortController().signal)).toEqual({
      content: 'hello', encoding: 'utf8', truncated: false
    })
    expect(sftpDownloadChunk).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: host.id, path: '/x/a.txt', offset: 0 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
  })

  it('过滤 . 与 ..，并把点开头的项标成隐藏', async () => {
    const source = createSftpBrowserSource(host, () => fakeApi())
    const listing = await source.list('/x')
    expect(listing.entries.map((entry) => entry.name)).toEqual(['.env', 'a.txt'])
    expect(listing.entries[0].hidden).toBe(true)
    expect(listing.entries[1].hidden).toBe(false)
    expect(listing.entries[1].mode).toBe(0o100644)
    expect(listing.entries[1].uid).toBe(1000)
    expect(listing.entries[1].gid).toBe(1000)
  })

  it('递归下载跳过文件和目录链接，普通文件照常下载', async () => {
    const file = { name: 'a', path: '/x/a', size: 1, mtime: 0, isDir: false }
    const api = fakeApi({ sftpList: async () => ({ path: '/x', entries: [
      file, { ...file, name: 'b', path: '/x/b', isSymlink: true },
      { ...file, name: 'c', path: '/x/c', isSymlink: true, linkInfo: { state: 'ok', isDir: true } }
    ] }) })
    const source = createSftpBrowserSource(host, () => api)
    await source.download!([{ ...file, name: 'x', path: '/x', isDir: true }])
    expect(runDownload).toHaveBeenCalledTimes(1)
    expect(runDownload).toHaveBeenCalledWith(expect.objectContaining({ path: '/x/a' }))
  })

  it('上传文件夹时逐级建目录，再传到最深层', async () => {
    const api = fakeApi()
    const source = createSftpBrowserSource(host, () => api)
    const file = {
      name: 'a.txt',
      size: 3,
      webkitRelativePath: 'dir/sub/a.txt'
    } as unknown as File

    await source.upload!([file], '/x')

    expect(api.sftpMkdir).toHaveBeenCalledWith('host-1', '/x/dir')
    expect(api.sftpMkdir).toHaveBeenCalledWith('host-1', '/x/dir/sub')
    expect(runUpload).toHaveBeenCalledWith(
      expect.objectContaining({ hostId: 'host-1', dir: '/x/dir/sub' })
    )
  })
})
