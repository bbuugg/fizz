/** 防回归：草稿另存经 API 传递独占创建意图，409 保留为结构化冲突，不依赖目录列表。 */
import { beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from '@fizz/agent-client/api'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { workspaceSource } from './files-source'

vi.mock('@fizz/agent-kit/shared/lib/fs-changed', () => ({ notifyWorkspaceFsChanged: vi.fn() }))

const writeWorkspaceFile = vi.fn()
beforeEach(() => { vi.resetAllMocks() })

it('默认防覆盖；只有确认后的调用才传 overwrite=true', async () => {
  const source = workspaceSource(() => ({ workspaces: [], api: { writeWorkspaceFile } }) as unknown as AgentApp, 'ws')
  await expect(source.saveAs!('.env', 'new', false)).resolves.toEqual({ ok: true })
  expect(writeWorkspaceFile).toHaveBeenLastCalledWith('ws', '.env', 'new', false)
  await source.saveAs!('.env', 'new', true)
  expect(writeWorkspaceFile).toHaveBeenLastCalledWith('ws', '.env', 'new', true)
})

it('服务端发现被忽略/未列出的同名文件时返回冲突，不自动重试覆盖', async () => {
  writeWorkspaceFile.mockRejectedValue(new ApiError('exists', 409))
  const source = workspaceSource(() => ({ workspaces: [], api: { writeWorkspaceFile } }) as unknown as AgentApp, 'ws')
  await expect(source.saveAs!('.env', 'new', false)).resolves.toMatchObject({ ok: false, conflict: true })
  expect(writeWorkspaceFile).toHaveBeenCalledOnce()
})

it('searchFiles 把工作区 id、查询词与 limit 透传给按名称搜索接口', async () => {
  const searchWorkspaceFiles = vi.fn(async () => ({ entries: [] }))
  const source = workspaceSource(() => ({ workspaces: [], searchWorkspaceFiles }) as unknown as AgentApp, 'ws-2')
  await source.searchFiles?.('panel', { limit: 50 })
  expect(searchWorkspaceFiles).toHaveBeenCalledWith('ws-2', 'panel', 50)
})
