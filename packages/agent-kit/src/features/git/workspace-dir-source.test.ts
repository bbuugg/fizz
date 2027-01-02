/**
 * 防「目录映射选择器列出文件 / 给出绝对路径 / 根目录回不去」这类回归。
 *
 * 选择器只服务于工作区内相对路径，与 `useDirectoryPicker`（本机绝对路径）两条口径
 * 不能混：这里只列 `type === 'dir'` 的条目，根目录统一为 `''`，父目录逐级收敛到 `null`。
 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
import { normalizeWorkspaceDirPath, workspaceDirParent, workspaceDirSource } from './workspace-dir-source'

function makeApi() {
  const listWorkspaceFiles = vi.fn(async (_id: string, dir = '') => {
    const prefix = dir ? `${dir}/` : ''
    return {
      entries: [
        { name: 'README.md', path: `${prefix}README.md`, type: 'file' as const },
        { name: 'backend', path: `${prefix}backend`, type: 'dir' as const },
        { name: 'web', path: `${prefix}web`, type: 'dir' as const }
      ]
    }
  })
  return { api: { listWorkspaceFiles } as unknown as AgentApi, listWorkspaceFiles }
}

describe('workspaceDirSource', () => {
  it('根目录与父目录的归一化', () => {
    expect(normalizeWorkspaceDirPath('')).toBe('')
    expect(normalizeWorkspaceDirPath('.')).toBe('')
    expect(normalizeWorkspaceDirPath('./apps/backend/')).toBe('apps/backend')
    expect(normalizeWorkspaceDirPath('apps\\backend\\')).toBe('apps/backend')
    expect(workspaceDirParent('')).toBeNull()
    expect(workspaceDirParent('.')).toBeNull()
    expect(workspaceDirParent('apps')).toBe('')
    expect(workspaceDirParent('apps/backend')).toBe('apps')
  })

  it('只列目录，路径为工作区相对路径', async () => {
    const { api, listWorkspaceFiles } = makeApi()
    const source = workspaceDirSource(api, 'ws-1')
    const root = await source.list('')

    expect(listWorkspaceFiles).toHaveBeenCalledWith('ws-1', '')
    expect(root).toEqual({
      path: '',
      parent: null,
      entries: [
        { name: 'backend', path: 'backend' },
        { name: 'web', path: 'web' }
      ]
    })
  })

  it('子目录的 parent 逐级可退，不会越出工作区根', async () => {
    const { api, listWorkspaceFiles } = makeApi()
    const source = workspaceDirSource(api, 'ws-1')
    const deep = await source.list('apps/backend/')

    expect(listWorkspaceFiles).toHaveBeenCalledWith('ws-1', 'apps/backend')
    expect(deep.path).toBe('apps/backend')
    expect(deep.parent).toBe('apps')
    expect(deep.entries[0]?.path).toBe('apps/backend/backend')
  })
})
