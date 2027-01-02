/** 防回归：图片比较复用只读 Git 查询和选仓库/远端 backend，不另开无鉴权媒体旁路。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ read: vi.fn(), exec: vi.fn(), backend: {}, workspace: { id: 'ws', path: '/remote/project', remote: { hostId: 'host' } } }))
vi.mock('@fizz/workspace/git', () => ({ readGitWorkbench: state.read }))
vi.mock('@/lib/server/state', () => ({ domain: { getWorkspace: () => state.workspace } }))
vi.mock('@/lib/workspace-repo', () => ({ gitExecFor: () => state.exec, repoBackendFor: () => state.backend, notRepoMessage: () => 'not repo' }))
vi.mock('@/lib/git-repositories', () => ({ selectedRoot: async () => '/remote/project/nested' }))
vi.mock('@/app/api/_lib/auth', () => ({ jsonError: (status: number, error: string) => Response.json({ error }, { status }) }))
vi.mock('@/app/api/_lib/http', () => ({ fail: (error: unknown) => Response.json({ error: String(error) }, { status: 500 }) }))
import { GET } from './route'

beforeEach(() => { state.read.mockReset().mockResolvedValue({ imageDiff: { before: { state: 'missing' }, after: { state: 'ready' } } }) })
describe('Git image workbench route', () => {
  it('透传图片查询、暂存布尔与 revision，不退回本地文件读取', async () => {
    const response = await GET(new Request('http://localhost/api/workspaces/ws/git/workbench?view=image&path=a.png&staged=true&repo=nested&from=HEAD~1&to=HEAD'), { params: Promise.resolve({ id: 'ws' }) })
    expect(response.status).toBe(200)
    expect(state.read).toHaveBeenCalledWith('/remote/project/nested', expect.objectContaining({ view: 'image', path: 'a.png', staged: true, from: 'HEAD~1', to: 'HEAD' }), state.exec, state.backend)
    expect(await response.json()).toHaveProperty('imageDiff')
  })
  it('未知查询仍被拒绝', async () => {
    const response = await GET(new Request('http://localhost/?view=unknown'), { params: Promise.resolve({ id: 'ws' }) })
    expect(response.status).toBe(400)
    expect(state.read).not.toHaveBeenCalled()
  })
})
