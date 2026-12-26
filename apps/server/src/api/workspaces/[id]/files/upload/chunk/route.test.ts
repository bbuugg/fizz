/** 防回归：工作区分片上传按 index 串行拼接、冲突 409、末片核对大小并删掉写坏的文件。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalBackend } from '@fizz/tools'
import type { FsUploadChunkInput } from '@fizz/contracts/agent-api'

const state = vi.hoisted(() => ({ root: '', remote: false, checked: vi.fn(), append: vi.fn() }))

vi.mock('@/lib/server/state', () => ({
  domain: {
    getWorkspace: () => (state.root ? { id: 'ws-1', path: state.root, ...(state.remote ? { remote: { hostId: 'host' } } : {}) } : null)
  }
}))
vi.mock('@/lib/workspace-files', () => ({
  workspaceFilesBackend: (workspace: { path: string }) => state.remote ? {
    ...createLocalBackend(workspace.path), kind: 'remote',
    stat: async (path: string) => ({ type: path === state.root ? 'dir' : 'file', size: 3 })
  } : createLocalBackend(workspace.path)
}))
vi.mock('@/lib/workspace-file-index', () => ({
  invalidateWorkspaceFileIndex: vi.fn()
}))
vi.mock('@/lib/server/ssh/sftp', () => ({
  sftpService: { appendFile: state.append }
}))
vi.mock('@/lib/server/ssh/workspace-backend', () => ({ resolveRemoteWorkspacePath: state.checked }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: async (request: Request) => {
    try {
      return await request.json()
    } catch {
      return null
    }
  },
  jsonError: (status: number, message: string) =>
    Response.json({ error: message }, { status }),
  describeError: (err: unknown) => ({
    status: 500,
    message: err instanceof Error ? err.message : String(err)
  })
}))

const { POST } = await import('./route')
const params = { params: Promise.resolve({ id: 'ws-1' }) }

function request(body: unknown): Request {
  return new Request('http://localhost/api/workspaces/ws-1/files/upload/chunk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

function chunk(overrides: Partial<FsUploadChunkInput> & { data?: string }): FsUploadChunkInput {
  const { data, ...rest } = overrides
  return {
    path: 'big.bin',
    index: 0,
    dataBase64: Buffer.from(data ?? '').toString('base64'),
    totalBytes: Buffer.byteLength(data ?? ''),
    last: true,
    ...rest
  }
}

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fizz-ws-upload-'))
  state.root = root
  state.remote = false
  state.checked.mockReset()
  state.append.mockReset()
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('工作区分片上传', () => {
  it('远端上传不能绕过真实路径检查；实际写入使用已校验的真实路径', async () => {
    state.remote = true
    state.checked.mockRejectedValueOnce(new Error('路径越界'))
    const rejected = await POST(request(chunk({ data: 'abc', overwrite: true })), params)
    expect(rejected.status).not.toBe(204)
    expect(state.append).not.toHaveBeenCalled()
    state.checked.mockResolvedValueOnce('/real/root/checked.bin')
    const accepted = await POST(request(chunk({ data: 'abc', overwrite: true })), params)
    expect(accepted.status).toBe(204)
    expect(state.append).toHaveBeenCalledWith('host', '/real/root', 'checked.bin', Buffer.from('abc'), { index: 0 })
  })

  it('按 index 串行拼接完整文件，末片核对大小', async () => {
    const head = 'hello '
    const tail = 'world'
    const first = await POST(
      request(
        chunk({ index: 0, data: head, totalBytes: head.length + tail.length, last: false })
      ),
      params
    )
    expect(first.status).toBe(204)
    const second = await POST(
      request(chunk({ index: 1, data: tail, totalBytes: head.length + tail.length, last: true })),
      params
    )
    expect(second.status).toBe(204)
    expect((await readFile(join(root, 'big.bin'), 'utf8'))).toBe('hello world')
  })

  it('末片大小不符时删掉写坏的文件并报错', async () => {
    const response = await POST(request(chunk({ data: 'abc', totalBytes: 10 })), params)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('上传不完整') })
    await expect(stat(join(root, 'big.bin'))).rejects.toThrow()
  })

  it('前一片没到就追加时报分片顺序错误', async () => {
    const response = await POST(request(chunk({ index: 1, data: 'tail' })), params)
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('分片顺序错误') })
    await expect(stat(join(root, 'big.bin'))).rejects.toThrow()
  })

  it('同名默认 409，overwrite 才覆盖；零字节文件可创建', async () => {
    await POST(request(chunk({ data: 'one' })), params)
    const dup = await POST(request(chunk({ data: 'two' })), params)
    expect(dup.status).toBe(409)
    const overwritten = await POST(request(chunk({ data: 'two', overwrite: true })), params)
    expect(overwritten.status).toBe(204)
    expect(await readFile(join(root, 'big.bin'), 'utf8')).toBe('two')

    const empty = await POST(request(chunk({ path: 'empty.txt', data: '', totalBytes: 0 })), params)
    expect(empty.status).toBe(204)
    expect((await stat(join(root, 'empty.txt'))).size).toBe(0)
  })

  it('目标父目录不存在 / 越界路径 / 超大片长都会拒绝', async () => {
    const missingDir = await POST(request(chunk({ path: 'no-dir/a.txt', data: 'a' })), params)
    expect(missingDir.status).toBe(400)
    const escaped = await POST(request(chunk({ path: '../a.txt', data: 'a' })), params)
    expect(escaped.status).toBe(403)
    const oversized = await POST(
      request(chunk({ dataBase64: 'A'.repeat(Math.ceil((4 * 1024 * 1024) / 3) * 4 + 4), totalBytes: 0 })),
      params
    )
    expect(oversized.status).toBe(400)
    expect(await oversized.json()).toMatchObject({ error: expect.stringContaining('单个分片超过上限') })
  })
})
