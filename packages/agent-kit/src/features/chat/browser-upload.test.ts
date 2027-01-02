/** 防回归：分片上传必须严格串行、末片带 last、单片失败立即停止并通知服务端清理。 */
import { describe, expect, it, vi } from 'vitest'
import { BROWSER_UPLOAD_CHUNK_BYTES } from '@fizz/workspace/browser-types'
import type { BrowserCommand } from '@fizz/workspace/browser-types'
import type { RequestBrowser } from './use-browser-session'
import { uploadBrowserFile } from './browser-upload'

function fixture(result: (cmd: BrowserCommand, n: number) => object = () => ({ uploaded: true })) {
  const commands: BrowserCommand[] = []
  const request = vi.fn(async (cmd: BrowserCommand) => {
    commands.push(cmd)
    return result(cmd, commands.length)
  })
  return { commands, request: request as unknown as RequestBrowser, spy: request }
}

describe('浏览器上传分片', () => {
  it('按 chunk 串行发送，每片 index 递增，最后一片才带 last', async () => {
    const size = BROWSER_UPLOAD_CHUNK_BYTES * 2 + 3
    const { commands, request } = fixture()
    const readChunk = vi.fn(async (start: number, end: number) => `${start}-${end}`)
    const progress: number[] = []
    const ok = await uploadBrowserFile({
      id: 7,
      name: 'big.bin',
      mime: 'application/octet-stream',
      size,
      readChunk,
      request,
      onProgress: (sent) => progress.push(sent)
    })
    expect(ok).toBe(true)
    expect(readChunk.mock.calls).toEqual([
      [0, BROWSER_UPLOAD_CHUNK_BYTES],
      [BROWSER_UPLOAD_CHUNK_BYTES, BROWSER_UPLOAD_CHUNK_BYTES * 2],
      [BROWSER_UPLOAD_CHUNK_BYTES * 2, size]
    ])
    expect(commands.map((cmd) => cmd.op)).toEqual(['upload', 'upload', 'upload'])
    for (const [i, cmd] of commands.entries()) {
      expect(cmd).toMatchObject({
        op: 'upload',
        id: 7,
        size,
        index: i,
        last: i === 2
      })
    }
    expect(progress).toEqual([BROWSER_UPLOAD_CHUNK_BYTES, BROWSER_UPLOAD_CHUNK_BYTES * 2, size])
  })

  it('0 字节文件也发一片 last 空分片', async () => {
    const { commands, request } = fixture()
    const readChunk = vi.fn(async () => '')
    const ok = await uploadBrowserFile({
      id: 3,
      name: 'empty.txt',
      mime: 'text/plain',
      size: 0,
      readChunk,
      request
    })
    expect(ok).toBe(true)
    expect(readChunk).toHaveBeenCalledWith(0, 0)
    expect(commands).toEqual([
      expect.objectContaining({ op: 'upload', index: 0, last: true, data: '' })
    ])
  })

  it('单片失败立即停止后续分片，并发 uploadCancel 清理', async () => {
    const size = BROWSER_UPLOAD_CHUNK_BYTES * 3
    const { commands, request } = fixture((cmd) =>
      cmd.op === 'upload' && cmd.index === 1 ? {} : { uploaded: true }
    )
    const readChunk = vi.fn(async () => 'eA==')
    const ok = await uploadBrowserFile({
      id: 9,
      name: 'big.bin',
      mime: 'application/octet-stream',
      size,
      readChunk,
      request
    })
    expect(ok).toBe(false)
    expect(readChunk).toHaveBeenCalledTimes(2)
    expect(commands.at(-1)).toEqual({ op: 'uploadCancel', id: 9 })
    expect(commands.filter((cmd) => cmd.op === 'upload')).toHaveLength(2)
  })
})
