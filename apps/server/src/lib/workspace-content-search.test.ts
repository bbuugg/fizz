/**
 * 防回归：文件面板的正文搜索必须按**字面量**匹配（用户输入的 `.` 不能当通配符），
 * 命中汇总 / 截断旗子 / 搜索起点透传也不能被后续重构悄悄改掉。
 */
import { describe, expect, it, vi } from 'vitest'
import type {
  WorkspaceBackend,
  WorkspaceSearchFile,
  WorkspaceSearchOptions
} from '@fizz/contracts/workspace'
import { CONTENT_SEARCH_LIMIT, searchWorkspaceContent } from './workspace-content-search'

type FakeFile = { file: string; hits: Array<{ line: number; text: string }> }

function fakeBackend(files: FakeFile[] = []) {
  const search = vi.fn(
    async (_opts: WorkspaceSearchOptions): Promise<WorkspaceSearchFile[]> => files
  )
  const ignoreChecker = vi.fn(async () => () => false)
  const backend = { search, ignoreChecker } as unknown as WorkspaceBackend
  return { backend, search }
}

describe('searchWorkspaceContent', () => {
  it('正则元字符按字面量处理', async () => {
    const { backend, search } = fakeBackend()
    await searchWorkspaceContent(backend, 'a.b(c)[d]')
    const opts = search.mock.calls[0][0]
    expect(opts.pattern).toBe('a\\.b\\(c\\)\\[d\\]')
    expect(opts.caseInsensitive).toBe(true)
    expect(opts.context).toBe(0)
  })

  it('空查询直接返回空结果，不打后端', async () => {
    const { backend, search } = fakeBackend()
    await expect(searchWorkspaceContent(backend, '   ')).resolves.toEqual({ files: [] })
    expect(search).not.toHaveBeenCalled()
  })

  it('搜索词去首尾空白后透传', async () => {
    const { backend, search } = fakeBackend()
    await searchWorkspaceContent(backend, '  needle  ')
    expect(search.mock.calls[0][0].pattern).toBe('needle')
  })

  it('搜索起点与命中上限透传', async () => {
    const { backend, search } = fakeBackend()
    await searchWorkspaceContent(backend, 'x', { subPath: 'src/lib', limit: 7 })
    const opts = search.mock.calls[0][0]
    expect(opts.subPath).toBe('src/lib')
    expect(opts.maxResults).toBe(7)
  })

  it('超过服务端上限时夹到 CONTENT_SEARCH_LIMIT', async () => {
    const { backend, search } = fakeBackend()
    await searchWorkspaceContent(backend, 'x', { limit: 9999 })
    expect(search.mock.calls[0][0].maxResults).toBe(CONTENT_SEARCH_LIMIT)
  })

  it('把 file 映射成 path，并原样带回命中行', async () => {
    const { backend } = fakeBackend([
      { file: 'a.ts', hits: [{ line: 2, text: 'foo' }] },
      { file: 'b/c.ts', hits: [{ line: 9, text: 'foo foo' }] }
    ])
    const result = await searchWorkspaceContent(backend, 'foo', { limit: 3 })
    expect(result.files).toEqual([
      { path: 'a.ts', hits: [{ line: 2, text: 'foo' }] },
      { path: 'b/c.ts', hits: [{ line: 9, text: 'foo foo' }] }
    ])
    expect(result.truncated).toBeUndefined()
  })

  it('命中数达到上限时置 truncated', async () => {
    const { backend } = fakeBackend([
      { file: 'a.ts', hits: [{ line: 1, text: 'x' }, { line: 2, text: 'x' }] }
    ])
    const result = await searchWorkspaceContent(backend, 'x', { limit: 2 })
    expect(result.truncated).toBe(true)
  })
})
