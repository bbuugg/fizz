/** 防回归：Git 配置路由只读写白名单键、校验请求体，并经仓库写锁执行 git config。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  workspace: { id: 'ws', path: '/repo', remote: undefined },
  getWorkspace: vi.fn(),
  root: vi.fn(),
  exec: vi.fn()
}))
vi.mock('@/lib/server/state', () => ({ domain: { getWorkspace: mock.getWorkspace } }))
vi.mock('@/lib/git-repositories', () => ({ selectedRoot: mock.root }))
vi.mock('@/lib/git-write-queue', () => ({
  serializeGitWrite: async (
    _key: string,
    _signal: AbortSignal,
    run: () => Promise<unknown>
  ) => run()
}))
vi.mock('@/lib/workspace-repo', () => ({
  gitExecFor: () => mock.exec,
  notRepoMessage: () => '不是 git 仓库'
}))
vi.mock('@/app/api/_lib/auth', () => ({
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
  parseJsonBody: async (request: Request) => {
    try {
      return await request.json()
    } catch {
      return null
    }
  }
}))
import { GET, POST } from './route'

const configList = (entries: Record<string, string>) =>
  Object.entries(entries).map(([key, value]) => `${key}\n${value}`).join('\0') + '\0'

beforeEach(() => {
  vi.resetAllMocks()
  mock.getWorkspace.mockReturnValue(mock.workspace)
  mock.root.mockResolvedValue('/repo')
  const local: Record<string, string> = { 'user.name': '仓库名' }
  const global: Record<string, string> = { 'user.email': 'g@example.com', 'core.editor': 'vim' }
  mock.exec.mockImplementation(async (_cwd: string, args: string[]) => {
    if (args[0] === 'rev-parse') return { ok: true, stdout: '/repo/.git\n', stderr: '' }
    if (args[0] === 'config' && args.includes('--list')) {
      if (args.includes('--local')) return { ok: true, stdout: configList(local), stderr: '' }
      if (args.includes('--global')) return { ok: true, stdout: configList(global), stderr: '' }
      return { ok: true, stdout: configList({ ...global, ...local }), stderr: '' }
    }
    return { ok: true, stdout: '', stderr: '' }
  })
})

const context = { params: Promise.resolve({ id: 'ws' }) }

describe('GET git config', () => {
  it('返回三层配置，仅含白名单键', async () => {
    const response = await GET(new Request('http://localhost/api/workspaces/ws/git/config'), context)
    await expect(response.json()).resolves.toEqual({
      local: { 'user.name': '仓库名' },
      global: { 'user.email': 'g@example.com' },
      effective: { 'user.name': '仓库名', 'user.email': 'g@example.com' }
    })
  })

  it('不是仓库时返回 400', async () => {
    mock.root.mockResolvedValue(null)
    const response = await GET(new Request('http://localhost/api/workspaces/ws/git/config'), context)
    expect(response.status).toBe(400)
  })
})

describe('POST git config', () => {
  it('拒绝非白名单键且不执行任何写入', async () => {
    const response = await POST(
      new Request('http://localhost/api/workspaces/ws/git/config', {
        method: 'POST',
        body: JSON.stringify({ updates: [{ scope: 'local', key: 'core.sshCommand', value: 'id' }] })
      }),
      context
    )
    expect(response.status).toBe(400)
    expect(
      mock.exec.mock.calls.some(([, args]) => args.includes('--replace-all'))
    ).toBe(false)
  })

  it('去掉首尾空白，空串按取消设置处理，并返回保存后的配置', async () => {
    const response = await POST(
      new Request('http://localhost/api/workspaces/ws/git/config', {
        method: 'POST',
        body: JSON.stringify({
          updates: [
            { scope: 'local', key: 'user.email', value: '  me@example.com ' },
            { scope: 'global', key: 'user.email', value: '   ' }
          ]
        })
      }),
      context
    )
    expect(response.status).toBe(200)
    const configCalls = mock.exec.mock.calls.map(([, args]) => args).filter((args) => args[0] === 'config')
    expect(configCalls).toEqual(
      expect.arrayContaining([
        ['config', '--local', '--replace-all', 'user.email', 'me@example.com'],
        ['config', '--global', '--unset-all', 'user.email']
      ])
    )
  })
})
