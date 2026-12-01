// 防止大文件分片上传退回「整文件 base64 / 缺字段当空文件」：覆盖拼接、顺序、大小核对与 0 字节文件。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FmUploadChunkInput } from '@fizz/contracts/agent-api'

// 路由用的是 server 的 `@/…` 别名（只在 vite.config.ts 里配过），测试里按相对路径接真实现
vi.mock('@/app/api/_lib/auth', async () => {
  const http = await import('../../../../server/lib/http')
  return {
    parseJsonBody: async (request: Request) => {
      try {
        return await request.json()
      } catch {
        return null
      }
    },
    jsonError: http.jsonError,
    describeError: http.describeError
  }
})
vi.mock(
  '@/lib/server/file-manager/paths',
  async () => await import('../../../../server/file-manager/paths')
)

const { POST } = await import('./route')

let dir = ''

function request(body: unknown): Request {
  return new Request('http://localhost/api/files/upload/chunk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

function chunk(overrides: Partial<FmUploadChunkInput> & { data?: string }): FmUploadChunkInput {
  const { data, ...rest } = overrides
  return {
    dir,
    name: 'big.bin',
    index: 0,
    dataBase64: Buffer.from(data ?? '').toString('base64'),
    totalBytes: Buffer.byteLength(data ?? ''),
    last: true,
    ...rest
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fizz-fm-upload-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('文件管理器的分片上传', () => {
  it('按 index 串行拼接出完整文件（最后一片核对大小）', async () => {
    const head = 'hello '
    const tail = 'world'
    const first = await POST(
      request(
        chunk({
          index: 0,
          data: head,
          totalBytes: head.length + tail.length,
          last: false
        })
      )
    )
    expect(first.status).toBe(200)

    const second = await POST(
      request(
        chunk({
          index: 1,
          data: tail,
          totalBytes: head.length + tail.length,
          last: true
        })
      )
    )
    expect(second.status).toBe(200)
    expect((await readFile(join(dir, 'big.bin'))).toString()).toBe('hello world')
  })

  it('最后一片大小对不上时删掉写坏的文件，而不是留着假装成功', async () => {
    const response = await POST(request(chunk({ data: 'abc', totalBytes: 10 })))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('上传不完整') })
    await expect(stat(join(dir, 'big.bin'))).rejects.toThrow()
  })

  it('前一片没到就追加：明确报分片顺序错误，不凭空造一个半截文件', async () => {
    const response = await POST(request(chunk({ index: 1, data: 'tail' })))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('分片顺序错误') })
    await expect(stat(join(dir, 'big.bin'))).rejects.toThrow()
  })

  it('缺失 dataBase64 直接拒绝（这是「0 字节却显示上传成功」的老根因）', async () => {
    const response = await POST(request({ dir, name: 'big.bin', index: 0, totalBytes: 0, last: true }))
    expect(response.status).toBe(400)
    await expect(stat(join(dir, 'big.bin'))).rejects.toThrow()
  })

  it('非首片的空片被拒绝（会把缺口藏在文件中间）', async () => {
    await POST(request(chunk({ index: 0, data: 'head', totalBytes: 4, last: false })))
    const response = await POST(request(chunk({ index: 1, data: '', totalBytes: 4, last: true })))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('分片内容为空') })
  })

  it('在解码前拒绝超过单片上限的 base64', async () => {
    const oversized = 'A'.repeat(Math.ceil(4 * 1024 * 1024 / 3) * 4 + 4)
    const response = await POST(request(chunk({ dataBase64: oversized, totalBytes: 0 })))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('单个分片超过上限') })
    await expect(stat(join(dir, 'big.bin'))).rejects.toThrow()
  })

  it('零字节文件仍能建出来（首片就是空片）', async () => {
    const response = await POST(request(chunk({ data: '', totalBytes: 0, last: true })))
    expect(response.status).toBe(200)
    expect((await stat(join(dir, 'big.bin'))).size).toBe(0)
  })

  it('同名文件默认 409，overwrite 才覆盖', async () => {
    await POST(request(chunk({ data: 'one' })))
    const dup = await POST(request(chunk({ data: 'two' })))
    expect(dup.status).toBe(409)
    const overwritten = await POST(request(chunk({ data: 'two', overwrite: true })))
    expect(overwritten.status).toBe(200)
    expect((await readFile(join(dir, 'big.bin'))).toString()).toBe('two')
  })
})
