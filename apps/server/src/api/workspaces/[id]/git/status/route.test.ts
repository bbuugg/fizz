/** 防回归：状态接口把暂存 / 更改两组统计送到客户端；子目录工作区、本地与 SSH 共用执行器和文件后端。全程 mock，无真实 Git / SFTP。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitStatusResult } from '@fizz/workspace/git'

const mock = vi.hoisted(() => ({
  workspace: { id: 'ws', path: '/repo/src', remote: { hostId: 'ssh' } },
  getWorkspace: vi.fn(),
  exec: vi.fn(),
  root: vi.fn(),
  backend: { join: vi.fn((_root: string, path: string) => `/repo/${path}`), stat: vi.fn(), readFile: vi.fn() }
}))
vi.mock('@/lib/server/state', () => ({ domain: { getWorkspace: mock.getWorkspace } }))
vi.mock('@/lib/git-repositories', () => ({ selectedRoot: mock.root }))
vi.mock('@/lib/workspace-repo', () => ({
  gitExecFor: () => mock.exec,
  workspaceRepoRoot: mock.root,
  repoBackendFor: () => mock.backend
}))
vi.mock('@/app/api/_lib/auth', () => ({
  jsonError: (status: number, error: string) => Response.json({ error }, { status })
}))
import { GET } from './route'

beforeEach(() => {
  vi.resetAllMocks()
  mock.getWorkspace.mockReturnValue(mock.workspace)
  mock.root.mockResolvedValue('/repo')
  mock.backend.join.mockImplementation((_root, path) => `/repo/${path}`)
  mock.backend.stat.mockResolvedValue({ type: 'file', size: 4 })
  mock.backend.readFile.mockResolvedValue(Buffer.from('a\nb\n'))
  mock.exec.mockImplementation(async (_cwd: string, args: string[]) => {
    let stdout = ''
    if (args.includes('--show-prefix')) stdout = 'src/\n'
    if (args[0] === 'status') stdout = [
      '# branch.head main',
      '1 MM N... 100644 100644 100644 abc def src/a.ts',
      '? src/new.ts',
      '? outside.ts'
    ].join('\n')
    if (args.includes('--numstat')) stdout = args.includes('--cached') ? '8\t2\tsrc/a.ts\0' : '3\t1\tsrc/a.ts\0'
    return { ok: true, stdout, stderr: '' }
  })
})

describe('GET git status 行数', () => {
  it('返回独立统计与未跟踪全文行数，所有命令都在注入执行器上运行', async () => {
    const response = await GET(new Request('http://localhost/api/workspaces/ws/git/status'), { params: Promise.resolve({ id: 'ws' }) })
    const result = await response.json() as GitStatusResult
    expect(result.isRepo).toBe(true)
    expect(result.changes).toHaveLength(2)
    expect(result.changes[0]).toMatchObject({
      path: 'src/a.ts',
      indexStat: { insertions: 8, deletions: 2, binary: false },
      worktreeStat: { insertions: 3, deletions: 1, binary: false }
    })
    expect(result.changes[1]?.worktreeStat).toEqual({ insertions: 2, deletions: 0, binary: false })
    expect(mock.backend.readFile).toHaveBeenCalledWith('/repo/src/new.ts', { maxBytes: 1024 * 1024 })
    const stats = mock.exec.mock.calls.filter(([, args]) => args.includes('--numstat'))
    expect(stats).toHaveLength(2)
    for (const [cwd, args] of stats) {
      expect(cwd).toBe('/repo')
      expect(args.slice(-2)).toEqual(['--', ':(literal)src/'])
    }
  })

  it('不是仓库时不拉统计、不读文件', async () => {
    mock.root.mockResolvedValue(null)
    const response = await GET(new Request('http://localhost/api/workspaces/ws/git/status'), { params: Promise.resolve({ id: 'ws' }) })
    expect((await response.json() as GitStatusResult).isRepo).toBe(false)
    expect(mock.exec).not.toHaveBeenCalled()
    expect(mock.backend.stat).not.toHaveBeenCalled()
  })
})
