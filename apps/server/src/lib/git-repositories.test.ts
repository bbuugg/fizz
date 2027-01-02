/** 防止普通子目录误识别为仓库、仓库消失后写入父仓库，以及跨目录选择。 */
import { posix } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { repositories, selectedRoot } from './git-repositories'

const mappings = vi.hoisted(() => ({ value: [] as { name: string; path: string }[] }))
const gitModules = vi.hoisted(() => ({ output: '', ok: true }))

vi.mock('../server/services/workspace-config', () => ({
  gitDirectoryMappingsOf: async () => mappings.value
}))

vi.mock('./workspace-repo', () => ({
  gitExecFor: () => async (cwd: string, args: string[]) => {
    if (args[0] === 'config') return { ok: gitModules.ok, stdout: gitModules.output, stderr: '' }
    if (args[0] === 'rev-parse') return { ok: true, stdout: cwd, stderr: '' }
    return { ok: false, stdout: '', stderr: '' }
  },
  workspaceRepoRoot: async ({ path }: { path: string }) => path === '/work/stale' ? '/work' : path,
  repoBackendFor: () => ({
    join: posix.join,
    readDir: async () => [
      ...['web', 'api #1', 'stale', 'docs'].map(name => ({ name, type: 'dir' })),
      { name: 'link', type: 'symlink' }
    ],
    stat: async (path: string) => path.includes('/docs/') ? null : { type: 'dir' }
  })
}))

describe('按工作区选择仓库', () => {
  const workspace = { id: 'ws-1', path: '/work' }
  const request = (name: string) => new Request(`http://localhost/git/status?repo=${encodeURIComponent(name)}`)
  beforeEach(() => {
    mappings.value = []
    gitModules.output = ''
    gitModules.ok = true
  })

  it('根仓库和直接子仓库同时可选，忽略普通目录和链接', async () => {
    expect(await repositories(workspace)).toEqual(['.', 'api #1', 'web'])
    expect(await selectedRoot(workspace, request('api #1'))).toBe('/work/api #1')
  })
  it.each(['', '..', '/work/web', 'web/other', 'web\\other', 'link', 'docs', 'stale', 'gone'])('拒绝无效目标 %s', async name => {
    expect(await selectedRoot(workspace, request(name))).toBeNull()
  })

  describe('目录映射', () => {
    it('登记工作区内多级子目录，并作为独立显示名出现在列表里', async () => {
      mappings.value = [{ name: '后端', path: 'apps/backend' }]
      const names = await repositories(workspace)
      expect(names[0]).toBe('.')
      expect(names.slice().sort()).toEqual(['.', 'api #1', 'web', '后端'].sort())
      expect(await selectedRoot(workspace, request('后端'))).toBe('/work/apps/backend')
    })

    it('映射目标不是仓库根（向上命中父仓库）时不可用', async () => {
      mappings.value = [{ name: 'stale-map', path: 'stale' }]
      expect(await repositories(workspace)).toEqual(['.', 'api #1', 'web'])
      expect(await selectedRoot(workspace, request('stale-map'))).toBeNull()
    })

    it('映射路径不存在或指向非目录时不可用', async () => {
      mappings.value = [{ name: 'missing', path: 'docs/inside' }]
      expect(await selectedRoot(workspace, request('missing'))).toBeNull()
    })

    it('与自动扫描同名的映射不重复出现在列表里', async () => {
      mappings.value = [{ name: 'web', path: 'apps/web' }]
      expect(await repositories(workspace)).toEqual(['.', 'api #1', 'web'])
    })

    it('旧数据（无 id）不读映射，行为与原版一致', async () => {
      mappings.value = [{ name: '后端', path: 'apps/backend' }]
      expect(await repositories({ path: '/work' })).toEqual(['.', 'api #1', 'web'])
      expect(await selectedRoot({ path: '/work' }, request('后端'))).toBeNull()
    })
  })

  describe('.gitmodules 只读派生', () => {
    beforeEach(() => {
      gitModules.output = [
        'submodule.plugins/agent-trace.path plugins/agent-trace',
        'submodule.plugins/todo.path plugins/todo',
        'submodule.docs/uninitialized.path docs/uninitialized',
        'submodule.other/agent-trace.path other/agent-trace',
        'submodule.bad.path ../escape'
      ].join('\n')
    })

    it('已初始化的 submodule 出现在列表并可被选中，未初始化 / 重名 / 越界路径跳过', async () => {
      const names = await repositories(workspace)
      expect(names).toContain('agent-trace')
      expect(names).toContain('todo')
      expect(names).not.toContain('uninitialized')
      expect(names.filter(n => n === 'agent-trace')).toHaveLength(1)
      // 末段重名时按路径字典序取第一条（other/agent-trace 排在 plugins/agent-trace 前）
      expect(await selectedRoot(workspace, request('agent-trace'))).toBe('/work/other/agent-trace')
      expect(await selectedRoot(workspace, request('todo'))).toBe('/work/plugins/todo')
      expect(await selectedRoot(workspace, request('uninitialized'))).toBeNull()
      expect(await selectedRoot(workspace, request('escape'))).toBeNull()
    })

    it('显式目录映射优先于同名 submodule', async () => {
      mappings.value = [{ name: 'agent-trace', path: 'apps/agent-trace' }]
      expect(await selectedRoot(workspace, request('agent-trace'))).toBe('/work/apps/agent-trace')
    })

    it('没有 .gitmodules 或 git config 失败时静默退回原有行为', async () => {
      gitModules.ok = false
      expect(await repositories(workspace)).toEqual(['.', 'api #1', 'web'])
      expect(await selectedRoot(workspace, request('agent-trace'))).toBeNull()
    })
  })
})
