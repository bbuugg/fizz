/** 防回归：另存为必须用后端独占创建，不能用过滤/截断的列表判断重名或静默覆盖。 */
import { beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ writeFile: vi.fn(), stat: vi.fn() }))
vi.mock('@/lib/server/state', () => ({ domain: { getWorkspace: () => ({ id: 'ws' }) } }))
vi.mock('@/lib/workspace-files', () => ({ workspaceFilesBackend: () => ({
  resolve: (path: string) => `/workspace/${path}`, writeFile: mock.writeFile, stat: mock.stat
}) }))
vi.mock('@/app/api/_lib/auth', () => ({
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status }),
  parseJsonBody: (request: Request) => request.json()
}))

import { POST } from './route'

beforeEach(() => { vi.resetAllMocks() })
const save = (overwrite?: boolean) => POST(new Request('http://localhost/files/read', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ path: '.env', content: 'new', ...(overwrite === undefined ? {} : { overwrite }) })
}), { params: Promise.resolve({ id: 'ws' }) })

it('不覆盖保存由后端原子检查已有文件（包含忽略文件和列表截断之外的文件）', async () => {
  mock.writeFile.mockRejectedValue(Object.assign(new Error('exists'), { code: 'EEXIST' }))
  expect((await save(false)).status).toBe(409)
  expect(mock.writeFile).toHaveBeenCalledWith('/workspace/.env', 'new', { createParents: false, exclusive: true })
  expect(mock.stat).not.toHaveBeenCalled()
})

it('用户明确确认覆盖后才允许替换内容；旧编辑保存行为不变', async () => {
  expect((await save(true)).status).toBe(204)
  expect(mock.writeFile).toHaveBeenLastCalledWith('/workspace/.env', 'new', { createParents: false, exclusive: false })
  expect((await save()).status).toBe(204)
})
