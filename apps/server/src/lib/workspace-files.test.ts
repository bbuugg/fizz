/** 防回归：远端复制走 cp，不得绕过 backend 的真实路径边界检查。 */
import { expect, it, vi } from 'vitest'
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
vi.mock('@/lib/server/ssh/workspace-backend', () => ({ createRemoteBackend: vi.fn() }))
vi.mock('@/lib/server/ssh/remote-command', () => import('../server/ssh/remote-command'))
import { copyWithinWorkspace } from './workspace-files'

it.each(['/srv/app/link/source', '/srv/app/link/dest'])('源或目标越界时不能执行 cp：%s', async (outside) => {
  const stat = vi.fn(async (path) => { if (path === outside) throw new Error('路径越界'); return null })
  const exec = vi.fn()
  const backend = { kind: 'remote', stat, exec } as unknown as WorkspaceBackend
  await expect(copyWithinWorkspace(backend, '/srv/app/link/source', '/srv/app/link/dest')).rejects.toThrow('路径越界')
  expect(exec).not.toHaveBeenCalled()
})
it('目标不存在时仍校验父目录，再执行正常复制', async () => {
  const stat = vi.fn().mockResolvedValue(null)
  const exec = vi.fn().mockResolvedValue({ reason: 'exit', exitCode: 0 })
  const backend = { kind: 'remote', stat, exec } as unknown as WorkspaceBackend
  await copyWithinWorkspace(backend, '/srv/app/source', '/srv/app/new')
  expect(stat.mock.calls.map(([path]) => path)).toEqual(['/srv/app/source', '/srv/app/new'])
  expect(exec).toHaveBeenCalledWith("cp -a -- '/srv/app/source' '/srv/app/new'", { timeoutMs: 120_000 })
})
