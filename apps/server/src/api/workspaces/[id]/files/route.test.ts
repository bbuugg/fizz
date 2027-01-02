/** 防止显式下载被忽略目录时，所有子项继承忽略规则而得到空 ZIP；包含忽略项须显式请求。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { posix } from 'node:path'
import { createIgnoreMatcher, parseGitignore, resolveInsidePosix } from '@fizz/workspace/workspace'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import { readZip } from '../../../../server/lib/zip'

const state = vi.hoisted(() => ({ backend: null as unknown as WorkspaceBackend, remote: false }))
vi.mock('@/lib/server/state', () => ({ domain: { getWorkspace: () => ({ id: 'ws', ...(state.remote ? { remote: {} } : {}) }) } }))
vi.mock('@/lib/workspace-files', () => ({ workspaceFilesBackend: () => state.backend }))
vi.mock('@/app/api/_lib/auth', () => ({ jsonError: (status: number, error: string) => Response.json({ error }, { status }) }))
vi.mock('@/lib/server/lib/zip', async () => {
  const actual = await import('../../../../server/lib/zip')
  return {
    ...actual,
    zipDirectory: vi.fn(async (_path: string, options: { ignore?: (abs: string, dir: boolean) => boolean }) => {
      const abs = '/ws/.vscode/settings.json'
      const skipped = options.ignore?.(abs, false) ? 1 : 0
      return { buffer: actual.createZip(skipped ? [] : [{ name: '.vscode/settings.json', data: Buffer.from('settings') }]), skipped }
    }),
  }
})
const { GET } = await import('./route')

beforeEach(() => {
  state.remote = false
  const ignore = createIgnoreMatcher(parseGitignore('.cache/\n'))
  state.backend = {
    resolve: (path: string) => resolveInsidePosix('/ws', path),
    rel: (abs: string) => posix.relative('/ws', abs),
    join: posix.join,
    basename: posix.basename,
    stat: vi.fn(async (abs: string) => ({ type: abs.endsWith('.json') ? 'file' : 'dir', size: 8, mtimeMs: 0 })),
    readDir: vi.fn(async () => [{ name: 'settings.json', type: 'file' }]),
    readFile: vi.fn(async () => Buffer.from('settings')),
    ignoreChecker: async () => ignore,
  } as unknown as WorkspaceBackend
})

const request = (query: string) => GET(new Request(`http://localhost/api/workspaces/ws/files?${query}`), { params: Promise.resolve({ id: 'ws' }) })

it('文件树跟随目录软链时保留链接身份，断链和根外链接不能展开', async () => {
  Object.assign(state.backend, {
    root: '/ws', kind: 'remote', dirname: posix.dirname,
    readDir: async () => ['alias', 'broken', 'outside'].map(name => ({ name, type: 'symlink' })),
    realpath: async (p: string) => {
      if (p === '/ws/broken') throw Object.assign(new Error(), { code: 2 })
      return p === '/ws/alias' ? '/ws/data' : p === '/ws/outside' ? '/elsewhere' : p
    }
  })
  const response = await request('dir=')
  expect((await response.json()).entries).toMatchObject([
    { path: 'alias', type: 'dir', isLink: true, linkInfo: { path: 'data', state: 'ok' } },
    { path: 'broken', type: 'file', isLink: true, linkInfo: { state: 'missing' } },
    { path: 'outside', type: 'file', isLink: true, linkInfo: { state: 'outside' } }
  ])
})

describe('工作区目录 ZIP', () => {
  it.each([false, true])('被忽略的根目录不再假成功返回空 ZIP，remote=%s', async (remote) => {
    state.remote = remote
    const response = await request('zip=.vscode')
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('包含被忽略项') })
    expect(state.backend.readFile).not.toHaveBeenCalled()
  })

  it.each([false, true])('确认包含忽略项后完整带回隐藏目录文件，remote=%s', async (remote) => {
    state.remote = remote
    const response = await request('zip=.vscode&includeIgnored=1')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/zip')
    expect(readZip(Buffer.from(await response.arrayBuffer()))).toEqual([{ name: '.vscode/settings.json', data: Buffer.from('settings') }])
  })

  it('gitignore 命中的根同样拒绝，显示被忽略开关不等于压缩授权', async () => {
    expect((await request('zip=.cache')).status).toBe(409)
    expect((await request('zip=.vscode&ignored=1')).status).toBe(409)
  })

  it('包含忽略项仍不能下载工作区以外的路径', async () => {
    expect((await request('zip=../outside&includeIgnored=1')).status).toBe(403)
    expect(state.backend.readFile).not.toHaveBeenCalled()
  })

  it('点开头不等于被忽略：未命中规则的隐藏目录照常下载', async () => {
    state.remote = true
    const response = await request('zip=.config')
    expect(response.status).toBe(200)
    expect(readZip(Buffer.from(await response.arrayBuffer())).map((file) => file.name)).toEqual(['.config/settings.json'])
  })

  it('普通目录默认仍过滤被忽略的子树，显式包含后才遍历它', async () => {
    state.remote = true
    vi.mocked(state.backend.readDir).mockImplementation(async (path) => path === '/ws/project'
      ? [{ name: 'readme.json', type: 'file' }, { name: '.vscode', type: 'dir' }]
      : [{ name: 'settings.json', type: 'file' }])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const filtered = await request('zip=project')
      expect(readZip(Buffer.from(await filtered.arrayBuffer())).map((file) => file.name)).toEqual(['project/readme.json'])
      expect(state.backend.readDir).not.toHaveBeenCalledWith('/ws/project/.vscode')
      const complete = await request('zip=project&includeIgnored=1')
      expect(readZip(Buffer.from(await complete.arrayBuffer())).map((file) => file.name)).toEqual(['project/readme.json', 'project/.vscode/settings.json'])
    } finally { warn.mockRestore() }
  })
})
