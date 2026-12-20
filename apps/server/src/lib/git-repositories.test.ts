/** 防止普通子目录误识别为仓库、仓库消失后写入父仓库，以及跨目录选择。 */
import { posix } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { repositories, selectedRoot } from './git-repositories'

vi.mock('./workspace-repo', () => ({
  gitExecFor: () => vi.fn(),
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
  const workspace = { path: '/work' }
  const request = (name: string) => new Request(`http://localhost/git/status?repo=${encodeURIComponent(name)}`)
  it('根仓库和直接子仓库同时可选，忽略普通目录和链接', async () => {
    expect(await repositories(workspace)).toEqual(['.', 'api #1', 'web'])
    expect(await selectedRoot(workspace, request('api #1'))).toBe('/work/api #1')
  })
  it.each(['', '..', '/work/web', 'web/other', 'web\\other', 'link', 'docs', 'stale', 'gone'])('拒绝无效目标 %s', async name => {
    expect(await selectedRoot(workspace, request(name))).toBeNull()
  })
})
