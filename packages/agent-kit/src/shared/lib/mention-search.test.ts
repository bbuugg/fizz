/** 防回归：@ 连打不排队，空结果 / 断线不挡重试，旧工作区的迟到结果不污染缓存。 */
import { describe, expect, it, vi } from 'vitest'
import type { FsSearchResult } from '@fizz/contracts/agent-api'
import { createMentionSearcher, mentionPanelResult, shouldShowMentionList } from './mention-search'

function hit(path: string): FsSearchResult {
  return { entries: [{ path, name: path, kind: 'file' }] }
}

describe('shouldShowMentionList', () => {
  it('连打和退格等待期间保留上次命中，收到空结果或失败后立即替换', () => {
    const previous = hit('src/app.ts')
    expect(mentionPanelResult(undefined, previous)).toBe(previous)
    expect(mentionPanelResult(undefined, undefined)).toBeUndefined()
    expect(mentionPanelResult(undefined, null)).toBeUndefined()
    expect(mentionPanelResult(undefined, { entries: [] })).toBeUndefined()
    expect(mentionPanelResult({ entries: [] }, previous)).toBeUndefined()
    expect(mentionPanelResult(null, previous)).toBeNull()
    expect(mentionPanelResult(hit('src/b.ts'), previous)).toEqual(hit('src/b.ts'))
  })

  it('连续输入时沿用上次的面板状态，不因等待搜索而重新打开空面板', () => {
    expect(shouldShowMentionList('xyz1', undefined, { entries: [] })).toBe(false)
    expect(shouldShowMentionList('File:xyz1', undefined, { entries: [] })).toBe(false)
    expect(shouldShowMentionList('src', undefined, hit('src.ts'))).toBe(true)
    expect(shouldShowMentionList('', undefined, { entries: [] })).toBe(true)
  })

  it('单独 @ 保留类型入口，带类型的查询没有命中时隐藏', () => {
    expect(shouldShowMentionList('', { entries: [] })).toBe(true)
    for (const query of ['File:', 'Folder:src', 'Skill:x']) {
      expect(shouldShowMentionList(query, { entries: [] })).toBe(false)
    }
  })

  it('没有匹配项时收起浮层，索引不完整也不显示空列表', () => {
    expect(shouldShowMentionList('xyz', { entries: [] })).toBe(false)
    expect(shouldShowMentionList('xyz', { entries: [], indexTruncated: true })).toBe(false)
  })

  it('只在点名期间显示搜索中、失败重试和文件或目录命中', () => {
    expect(shouldShowMentionList(null, undefined)).toBe(false)
    expect(shouldShowMentionList('', undefined)).toBe(true)
    expect(shouldShowMentionList('src', null)).toBe(true)
    expect(shouldShowMentionList('a', hit('a.ts'))).toBe(true)
    expect(shouldShowMentionList('src', { entries: [{ path: 'src', name: 'src', kind: 'dir' }] })).toBe(true)
  })
})

describe('createMentionSearcher', () => {
  it('空结果、失败、截断清单都不阻塞同词重试', async () => {
    const search = vi.fn(async (q: string) => hit(q))
      .mockResolvedValueOnce({ entries: [] })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...hit('other'), indexTruncated: true })
    const searcher = createMentionSearcher({ search })
    expect((await searcher.search('file')).entries).toEqual([])
    await expect(searcher.search('file')).rejects.toThrow('offline')
    await searcher.search('file')
    expect(await searcher.search('file')).toEqual(hit('file'))
    expect(search).toHaveBeenCalledTimes(4)
  })

  it('不同查询不排队，同词并发合并，退格命中缓存', async () => {
    const search = vi.fn(async (q: string) => hit(q))
    const searcher = createMentionSearcher({ search })
    const tasks = ['s', 'sr', 'src', ' SRC '].map(searcher.search)
    expect(search).toHaveBeenCalledTimes(3)
    await Promise.all(tasks)
    await searcher.search('sr')
    expect(search).toHaveBeenCalledTimes(3)
  })

  it('路径大小写不能共用直查结果', async () => {
    const searcher = createMentionSearcher({ search: async q => hit(q) })
    await searcher.search('src/A')
    expect(await searcher.search('src/a')).toEqual(hit('src/a'))
  })

  it('超出容量按最近使用淘汰，重复读取不续期', async () => {
    let clock = 0
    const search = vi.fn(async (q: string) => hit(q))
    const searcher = createMentionSearcher({ search, cacheLimit: 2, cacheTtlMs: 100, now: () => clock })
    for (const q of ['a', 'b', 'a', 'c', 'b']) await searcher.search(q)
    expect(search.mock.calls.flat()).toEqual(['a', 'b', 'c', 'b'])
    clock = 99
    await searcher.search('b')
    clock = 100
    await searcher.search('b')
    expect(search).toHaveBeenCalledTimes(5)
  })

  it('reset 后不复用旧请求，迟到的回复也不能覆盖新结果', async () => {
    let release!: (value: FsSearchResult) => void
    const old = new Promise<FsSearchResult>(resolve => { release = resolve })
    const search = vi.fn(async () => hit('new')).mockReturnValueOnce(old)
    const searcher = createMentionSearcher({ search })
    const pending = searcher.search('same')
    searcher.reset()
    await searcher.search('same')
    release(hit('old'))
    await pending
    expect(await searcher.search('same')).toEqual(hit('new'))
    expect(search).toHaveBeenCalledTimes(2)
  })
})
