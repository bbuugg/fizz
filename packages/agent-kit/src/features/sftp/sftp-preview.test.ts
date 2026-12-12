/** 防回归：SFTP 预览只读取远端分片，不触发另存为；限量、串行且关闭后不继续拉取。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
import { SFTP_CHUNK_BYTES } from '@fizz/contracts/agent-api'
import { createSftpPreviewSource, SFTP_PREVIEW_MEDIA_LIMIT, SFTP_PREVIEW_TEXT_LIMIT } from './sftp-preview'

function setup(bytes: Uint8Array) {
  const chunk = vi.fn(async ({ offset, length }: { offset: number; length: number }) => {
    const part = bytes.subarray(offset, offset + length)
    return { dataBase64: Buffer.from(part).toString('base64'), eof: part.length < length }
  })
  const download = vi.fn(async () => undefined)
  const source = createSftpPreviewSource('host-a', () => ({ sftpDownloadChunk: chunk }) as unknown as AgentApi, download)
  return { source, chunk, download, signal: new AbortController().signal }
}

describe('SFTP 页面预览', () => {
  it('UTF-8 文本跨分片完整还原，不调用下载', async () => {
    const text = 'a'.repeat(256 * 1024 - 1) + '中文\n# Markdown'
    const { source, chunk, download, signal } = setup(new TextEncoder().encode(text))
    expect(await source.read('/srv/a.md', signal)).toEqual({ content: text, encoding: 'utf8', truncated: false })
    expect(chunk).toHaveBeenCalledTimes(2)
    expect(chunk.mock.calls[0]?.[0]).toMatchObject({ hostId: 'host-a', path: '/srv/a.md', offset: 0 })
    expect(download).not.toHaveBeenCalled()
  })

  it('文本超过 2MB 只读前缀，并标记截断', async () => {
    const { source, chunk, signal } = setup(new Uint8Array(SFTP_PREVIEW_TEXT_LIMIT + 100).fill(97))
    const result = await source.read('/large.log', signal)
    expect(result.content.length).toBe(SFTP_PREVIEW_TEXT_LIMIT)
    expect(result.truncated).toBe(true)
    expect(chunk.mock.calls.reduce((n, [part]) => n + part.length, 0)).toBe(SFTP_PREVIEW_TEXT_LIMIT + 1)
  })

  it('恰好达到文本上限时不误报截断', async () => {
    const { source, signal } = setup(new Uint8Array(SFTP_PREVIEW_TEXT_LIMIT).fill(97))
    expect((await source.read('/exact.txt', signal)).truncated).toBe(false)
  })

  it('未知扩展名的二进制通过 NUL 检测拒绝文本展示', async () => {
    const { source, signal } = setup(new Uint8Array([65, 0, 66]))
    expect((await source.read('/unknown', signal)).encoding).toBe('base64')
  })

  it.each([['/a.png', 'image/png'], ['/a.svg', 'image/svg+xml'], ['/a.pdf', 'application/pdf'], ['/a.mp4', 'video/mp4'], ['/a.mp3', 'audio/mpeg']])('媒体 %s 使用正确 MIME', async (path, mime) => {
    const { source, signal } = setup(new Uint8Array([1, 2, 3]))
    const url = await source.mediaUrl(path, signal)
    try {
      const blob = await (await fetch(url)).blob()
      expect(blob.type).toBe(mime)
      expect(blob.size).toBe(3)
    } finally { URL.revokeObjectURL(url) }
  })

  it('已知媒体过大时不拉取数据，提示下载', async () => {
    const { source, chunk, signal } = setup(new Uint8Array())
    await expect(source.mediaUrl('/movie.mp4', signal, SFTP_PREVIEW_MEDIA_LIMIT + 1)).rejects.toThrow('下载')
    expect(chunk).not.toHaveBeenCalled()
  })

  it('目录 size 已过期时仍按实际字节数限制媒体读取', async () => {
    const { source, chunk, signal } = setup(new Uint8Array(SFTP_PREVIEW_MEDIA_LIMIT + 100).fill(97))
    await expect(source.mediaUrl('/growing.mp4', signal, 1)).rejects.toThrow('下载')
    expect(chunk.mock.calls.reduce((n, [part]) => n + part.length, 0)).toBe(SFTP_PREVIEW_MEDIA_LIMIT + 1)
  })

  it('关闭前已经取消时不发请求', async () => {
    const { source, chunk } = setup(new Uint8Array([97]))
    await expect(source.read('/a.txt', AbortSignal.abort())).rejects.toThrow()
    expect(chunk).not.toHaveBeenCalled()
  })

  it('上一片未返回前不发下一片', async () => {
    const { source, chunk, signal } = setup(new Uint8Array(256 * 1024 + 1).fill(97))
    let release!: (value: { dataBase64: string; eof: boolean }) => void
    chunk.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const reading = source.read('/a.txt', signal)
    await Promise.resolve()
    expect(chunk).toHaveBeenCalledTimes(1)
    release({ dataBase64: Buffer.alloc(256 * 1024, 97).toString('base64'), eof: false })
    expect((await reading).content.length).toBe(256 * 1024 + 1)
    expect(chunk).toHaveBeenCalledTimes(2)
  })

  it('整轮关闭后不再请求下一片（IPC 即使忽略 signal 也安全）', async () => {
    const { source, chunk } = setup(new Uint8Array(SFTP_CHUNK_BYTES * 2).fill(97))
    const controller = new AbortController()
    chunk.mockImplementationOnce(async () => {
      controller.abort()
      return { dataBase64: Buffer.alloc(SFTP_CHUNK_BYTES, 97).toString('base64'), eof: false }
    })
    await expect(source.read('/a.txt', controller.signal)).rejects.toThrow()
    expect(chunk).toHaveBeenCalledTimes(1)
  })

  it('0 字节且无 eof 按失败处理，不能无限循环', async () => {
    const { source, chunk, signal } = setup(new Uint8Array())
    chunk.mockResolvedValue({ dataBase64: '', eof: false })
    await expect(source.read('/a.txt', signal)).rejects.toThrow()
    expect(chunk).toHaveBeenCalledTimes(1)
  })

  it('下载保留独立入口，归档预览不回落到本地', async () => {
    const { source, download } = setup(new Uint8Array())
    const entry = { name: 'a.zip', path: '/a.zip', isDir: false, size: 3, mtime: 0 }
    expect(source.archive).toBeUndefined()
    await source.download(entry)
    expect(download).toHaveBeenCalledWith([entry])
  })
})
