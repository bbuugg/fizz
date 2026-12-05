// 防止一次性上传把「缺字段」当成空文件写盘（老症状：界面显示上传成功、大小是「-」、文件打不开）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FM_UPLOAD_INLINE_MAX_BYTES } from '@fizz/contracts/agent-api'

// 路由用的是 server 的 `@/…` 别名（只在 vite.config.ts 里配过），测试里按相对路径接真实现
vi.mock('@/app/api/_lib/auth', async () => {
  const http = await import('../../../server/lib/http')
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
  async () => await import('../../../server/file-manager/paths')
)

const { POST } = await import('./route')

let dir = ''

function request(body: unknown): Request {
  return new Request('http://localhost/api/files/upload', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fizz-fm-inline-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('文件管理器的一次性上传', () => {
  it('保留原始字节', async () => {
    const bytes = Buffer.from([0, 1, 2, 255])
    const response = await POST(
      request({ dir, name: 'a.bin', dataBase64: bytes.toString('base64') })
    )
    expect(response.status).toBe(200)
    expect(await readFile(join(dir, 'a.bin'))).toEqual(bytes)
  })

  it('缺 dataBase64 时拒绝，不落一个 0 字节文件', async () => {
    const response = await POST(request({ dir, name: 'a.bin' }))
    expect(response.status).toBe(400)
    await expect(stat(join(dir, 'a.bin'))).rejects.toThrow()
  })

  it('空字符串仍合法（用户真的传了个空文件）', async () => {
    const response = await POST(request({ dir, name: 'empty.txt', dataBase64: '' }))
    expect(response.status).toBe(200)
    expect((await stat(join(dir, 'empty.txt'))).size).toBe(0)
  })

  it('超过一次性上传上限时明确让客户端改走分片', async () => {
    const bytes = Buffer.alloc(FM_UPLOAD_INLINE_MAX_BYTES + 1)
    const response = await POST(
      request({ dir, name: 'big.bin', dataBase64: bytes.toString('base64') })
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('一次性上传上限') })
    await expect(stat(join(dir, 'big.bin'))).rejects.toThrow()
  })
})
