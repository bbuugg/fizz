/**
 * 防回归：正文搜索不指定 `path` 时必须搜整个工作区。
 *
 * 曾经拿空串直接调 `backend.stat('')`，本地 fs / 远端 SFTP 都回 null，于是用户只填了
 * 搜索词就得到「搜索范围不存在：.」。另一处坑是 `stat` 收绝对路径，传相对路径同样
 * 误判为不存在。这里把「空 = 根」和「先 resolve 再 stat」两条一起钉住。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => {
  const backend = {
    resolve: vi.fn((p: string) => {
      if (p === '..') throw new Error('路径越界')
      return p ? `/workspace/${p}` : '/workspace'
    }),
    stat: vi.fn(async (p: string) =>
      p === '/workspace/missing' ? null : ({ type: 'dir' as const, size: 0, mtimeMs: 0 })
    )
  }
  return {
    backend,
    getWorkspace: vi.fn(() => ({ id: 'ws-1' })),
    search: vi.fn(async () => ({ files: [] }))
  }
})

vi.mock('@/lib/server/state', () => ({ domain: { getWorkspace: mock.getWorkspace } }))
vi.mock('@/lib/workspace-files', () => ({ workspaceFilesBackend: () => mock.backend }))
vi.mock('@/lib/workspace-content-search', () => ({
  CONTENT_SEARCH_LIMIT: 200,
  CONTENT_SEARCH_MAX_QUERY_CHARS: 200,
  searchWorkspaceContent: mock.search
}))
vi.mock('@/app/api/_lib/auth', () => ({
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status })
}))

import { GET } from './route'

const params = { params: Promise.resolve({ id: 'ws-1' }) }
function request(query: string, path?: string) {
  const url = new URL('http://localhost/api/workspaces/ws-1/files/content-search')
  url.searchParams.set('q', query)
  if (path !== undefined) url.searchParams.set('path', path)
  return new Request(url)
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.getWorkspace.mockReturnValue({ id: 'ws-1' })
})

describe('GET 正文搜索', () => {
  it('没给 path 时搜整个工作区（空串解析到根再 stat）', async () => {
    const response = await GET(request('登录'), params)
    expect(response.status).toBe(200)
    expect(mock.backend.resolve).toHaveBeenCalledWith('')
    expect(mock.backend.stat).toHaveBeenCalledWith('/workspace')
    expect(mock.search).toHaveBeenCalledWith(mock.backend, '登录', { subPath: '', limit: 200 })
  })

  it('给了 path 时用解析后的绝对路径判存在，搜索仍收相对路径', async () => {
    const response = await GET(request('登录', 'src'), params)
    expect(response.status).toBe(200)
    expect(mock.backend.stat).toHaveBeenCalledWith('/workspace/src')
    expect(mock.search).toHaveBeenCalledWith(mock.backend, '登录', { subPath: 'src', limit: 200 })
  })

  it('范围真的不存在才报 404，越界报 403', async () => {
    const missing = await GET(request('登录', 'missing'), params)
    expect(missing.status).toBe(404)
    expect((await missing.json() as { error: string }).error).toContain('搜索范围不存在')
    expect((await GET(request('登录', '..'), params)).status).toBe(403)
  })
})
