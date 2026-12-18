/**
 * 工作区文件索引（`@` 点名的数据源）的单测。
 *
 * 防的回归是「按键又变慢」和「刚建的文件搜不到」这两头：
 * - 缓存没生效 / 缓存键串味 → 每次按键都重新列一遍树；
 * - 作废没生效 → 增删改之后索引里还是旧的；
 * - 并发重建没去重 → 连点了两下就并发跑两遍全量列举。
 *
 * ripgrep 与 `find` 全部 mock：单测里不 spawn 真实进程、不碰真实磁盘。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceBackend, WorkspaceDirEntry } from '@fizz/contracts/workspace'
import { ripgrepListFiles } from '@fizz/tools'
import { searchWorkspaceFiles } from './workspace-file-search'
import {
  FILE_INDEX_MAX_AGE_MS,
  FILE_INDEX_TTL_MS,
  getWorkspaceFileIndex,
  invalidateWorkspaceFileIndex,
  peekWorkspaceFileIndex,
  resetWorkspaceFileIndexes
} from './workspace-file-index'

vi.mock('@fizz/tools', () => ({ ripgrepListFiles: vi.fn() }))

const listMock = vi.mocked(ripgrepListFiles)
const ROOT = '/ws'

/** 内存树：只够走「并发遍历」这条兜底路径 */
function treeBackend(tree: Record<string, WorkspaceDirEntry[]>): WorkspaceBackend {
  const relOf = (abs: string): string => (abs === ROOT ? '' : abs.slice(ROOT.length + 1))
  return {
    kind: 'local',
    root: ROOT,
    resolve: (p: string) => (p ? `${ROOT}/${p}` : ROOT),
    rel: relOf,
    readDir: vi.fn(async (abs: string, _opts?: { withSize?: boolean }) => {
      const entries = tree[relOf(abs)]
      if (!entries) throw new Error(`ENOENT: ${abs}`)
      return entries
    }),
    ignoreChecker: async () => (rel: string, isDir: boolean) => isDir && rel === 'node_modules',
    find: vi.fn(async () => []),
    exec: vi.fn(),
    stat: vi.fn(async () => null),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    mkdirp: vi.fn(),
    remove: vi.fn(),
    rename: vi.fn(),
    search: vi.fn(async () => []),
    join: (...parts: string[]) => parts.join('/'),
    dirname: (p: string) => p.split('/').slice(0, -1).join('/'),
    basename: (p: string) => p.split('/').pop() ?? p
  } as unknown as WorkspaceBackend
}

let clock = 1_000_000

beforeEach(() => {
  clock = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  listMock.mockReset()
  resetWorkspaceFileIndexes()
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** 让「后台重建」这类不 await 的 promise 链跑完 */
const flush = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('getWorkspaceFileIndex', () => {
  it('本地优先用 ripgrep 一次性列全量，并从文件路径反推目录', async () => {
    listMock.mockResolvedValue(['src/a.php', 'b.ts'])
    const index = await getWorkspaceFileIndex(treeBackend({}), 'ws-1')
    expect(index.entries).toEqual([
      { path: 'src/a.php', name: 'a.php', kind: 'file' },
      { path: 'b.ts', name: 'b.ts', kind: 'file' },
      { path: 'src', name: 'src', kind: 'dir' }
    ])
    expect(index.truncated).toBe(false)
  })

  it('旧索引未命中时同一次查询等刷新，连续未命中不反复扫描', async () => {
    listMock.mockResolvedValueOnce(['a.ts']).mockResolvedValue(['src/NewFile.ts'])
    const backend = treeBackend({})
    await getWorkspaceFileIndex(backend, 'ws-1')
    clock += FILE_INDEX_TTL_MS + 1
    const search = (q: string) => searchWorkspaceFiles(backend, q, { cacheKey: 'ws-1' })
    expect((await search('newf')).entries[0]?.path).toBe('src/NewFile.ts')
    await search('missing')
    await search('missing2')
    expect(listMock).toHaveBeenCalledTimes(2)
  })

  it('根目录读取失败不能缓存成空工作区', async () => {
    listMock.mockResolvedValue(null)
    await expect(getWorkspaceFileIndex(treeBackend({}), 'ws-1')).rejects.toThrow('ENOENT')
    expect(peekWorkspaceFileIndex('ws-1')).toBeUndefined()
  })

  it('TTL 内不重复列举（按键共用一份清单）', async () => {
    listMock.mockResolvedValue(['a.ts'])
    const backend = treeBackend({})
    await getWorkspaceFileIndex(backend, 'ws-1')
    clock += FILE_INDEX_TTL_MS - 1
    await getWorkspaceFileIndex(backend, 'ws-1')
    expect(listMock).toHaveBeenCalledTimes(1)
  })

  it('同一工作区并发请求只列举一次', async () => {
    listMock.mockResolvedValue(['a.ts'])
    const backend = treeBackend({})
    await Promise.all([
      getWorkspaceFileIndex(backend, 'ws-1'),
      getWorkspaceFileIndex(backend, 'ws-1'),
      getWorkspaceFileIndex(backend, 'ws-1')
    ])
    expect(listMock).toHaveBeenCalledTimes(1)
  })

  it('过了 TTL 先回旧值、后台重建', async () => {
    listMock.mockResolvedValueOnce(['old.ts'])
    const backend = treeBackend({})
    await getWorkspaceFileIndex(backend, 'ws-1')
    listMock.mockResolvedValueOnce(['new.ts'])
    clock += FILE_INDEX_TTL_MS + 1
    const during = await getWorkspaceFileIndex(backend, 'ws-1')
    expect(during.entries.map((e) => e.path)).toEqual(['old.ts'])
    await flush()
    expect(peekWorkspaceFileIndex('ws-1')?.entries.map((e) => e.path)).toEqual(['new.ts'])
  })

  it('过期太久就同步等重建（结果不能一直旧下去）', async () => {
    listMock.mockResolvedValueOnce(['old.ts'])
    const backend = treeBackend({})
    await getWorkspaceFileIndex(backend, 'ws-1')
    listMock.mockResolvedValueOnce(['new.ts'])
    clock += FILE_INDEX_MAX_AGE_MS + 1
    const after = await getWorkspaceFileIndex(backend, 'ws-1')
    expect(after.entries.map((e) => e.path)).toEqual(['new.ts'])
  })

  it('作废后立即重建（增删改要走这条路）', async () => {
    listMock.mockResolvedValue(['a.ts'])
    const backend = treeBackend({})
    await getWorkspaceFileIndex(backend, 'ws-1')
    invalidateWorkspaceFileIndex('ws-1')
    await getWorkspaceFileIndex(backend, 'ws-1')
    expect(listMock).toHaveBeenCalledTimes(2)
  })

  it('作废时正在飞的那次重建不许把旧清单写回缓存', async () => {
    listMock.mockResolvedValueOnce(['stale.ts'])
    const backend = treeBackend({})
    const running = getWorkspaceFileIndex(backend, 'ws-1')
    invalidateWorkspaceFileIndex('ws-1')
    await running
    expect(peekWorkspaceFileIndex('ws-1')).toBeUndefined()
  })

  it('不同工作区的键互不影响', async () => {
    listMock.mockResolvedValueOnce(['a.ts']).mockResolvedValueOnce(['b.ts'])
    const backend = treeBackend({})
    await getWorkspaceFileIndex(backend, 'ws-1')
    const second = await getWorkspaceFileIndex(backend, 'ws-2')
    expect(second.entries.map((e) => e.path)).toEqual(['b.ts'])
  })

  it('没有 rg 时退回并发遍历，照样遵守忽略规则', async () => {
    listMock.mockResolvedValue(null)
    const backend = treeBackend({
      '': [{ name: 'src', type: 'dir' }, { name: 'node_modules', type: 'dir' }],
      src: [{ name: 'a.ts', type: 'file' }],
      node_modules: [{ name: 'dep.js', type: 'file' }]
    })
    const index = await getWorkspaceFileIndex(backend, 'ws-1')
    expect(index.entries.map((e) => e.path)).toEqual(['src/a.ts', 'src'])
  })

  it('远端走一次 find，不用为每个目录付往返', async () => {
    const backend = {
      ...treeBackend({}),
      kind: 'remote' as const,
      find: vi.fn(async () => ['r/a.ts', 'r/b.ts'])
    } as unknown as WorkspaceBackend
    const index = await getWorkspaceFileIndex(backend, 'ws-remote')
    expect(index.entries.map((e) => e.path)).toEqual(['r/a.ts', 'r/b.ts', 'r'])
    expect(backend.readDir).not.toHaveBeenCalled()
  })
})
