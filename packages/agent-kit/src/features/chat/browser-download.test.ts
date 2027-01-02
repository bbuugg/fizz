/** 防回归：分片下载必须按 offset 递增拼接、末片校验总长、任何错误片立即停止。 */
import { describe, expect, it, vi } from 'vitest'
import type { BrowserCommand } from '@fizz/workspace/browser-types'
import type { RequestBrowser } from './use-browser-session'
import { downloadBrowserFile } from './browser-download'

const b64 = (text: string) => Buffer.from(text).toString('base64')

describe('浏览器下载分片', () => {
  it('按 offset 递增拉取并拼回完整字节，最后一片按 done 收尾', async () => {
    const chunks = ['hello ', 'world']
    const size = chunks.join('').length
    const commands: BrowserCommand[] = []
    const request = vi.fn(async (cmd: BrowserCommand) => {
      commands.push(cmd)
      if (cmd.op !== 'download') return {}
      return {
        file: {
          name: 'result.txt',
          data: b64(chunks[cmd.offset === 0 ? 0 : 1]!),
          offset: cmd.offset,
          size,
          done: cmd.offset !== 0
        }
      }
    })
    const progress: [number, number][] = []
    const result = await downloadBrowserFile({
      id: 5,
      request: request as unknown as RequestBrowser,
      onProgress: (received, total) => progress.push([received, total])
    })
    expect(result?.name).toBe('result.txt')
    expect(new TextDecoder().decode(result?.bytes)).toBe('hello world')
    expect(commands).toEqual([
      { op: 'download', id: 5, offset: 0 },
      { op: 'download', id: 5, offset: 6 }
    ])
    expect(progress).toEqual([
      [6, size],
      [size, size]
    ])
  })

  it('服务端报错（request 返回空结果）时停止并返回 null', async () => {
    const request = vi.fn(async () => ({}))
    const result = await downloadBrowserFile({
      id: 1,
      request: request as unknown as RequestBrowser
    })
    expect(result).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('分片偏移错乱或没有推进时防止死循环', async () => {
    const request = vi.fn(async () => ({
      file: { name: 'x', data: '', offset: 3, size: 10, done: false }
    }))
    expect(
      await downloadBrowserFile({ id: 2, request: request as unknown as RequestBrowser })
    ).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })
})
