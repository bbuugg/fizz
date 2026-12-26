/** 防止 @ 点名切换类型丢关键字、跨类型串结果，或技能独占列表头部。 */
import { describe, expect, it, vi } from 'vitest'
import { parseMentionQuery, searchMentionProviders, toggleMentionKind, type MentionKind } from './mention-types'

function hit(kind: MentionKind, id: string) {
  return { key: `${kind}:${id}`, kind, id, label: id, providerId: kind }
}

describe('@ 类型选择', () => {
  it('切换或取消保留关键字，手写前缀忽略大小写', () => {
    expect(toggleMentionKind('src', 'file')).toBe('@File:src')
    expect(toggleMentionKind('file:src', 'dir')).toBe('@Folder:src')
    expect(toggleMentionKind('Folder:src', 'skill')).toBe('@Skill:src')
    expect(toggleMentionKind('Skill:src', 'skill')).toBe('@src')
    expect(parseMentionQuery('C:/Repo')).toEqual({ kind: undefined, keyword: 'C:/Repo' })
  })

  it('混排各来源；限定类型只请求相关来源，且不把前缀传给搜索', async () => {
    const files = vi.fn(async () => ({ entries: [hit('file', 'a'), hit('dir', 'ab')] }))
    const skills = vi.fn(async () => ({ entries: [hit('skill', 'ac'), hit('skill', 'ad')] }))
    const providers = [
      { id: 'files', kinds: ['file', 'dir'] as MentionKind[], search: files },
      { id: 'skills', kinds: ['skill'] as MentionKind[], search: skills }
    ]
    const ids = async (query: string) => (await searchMentionProviders(providers, query)).entries.map(e => e.id)
    expect(await ids('Folder:a')).toEqual(['ab'])
    expect(files).toHaveBeenCalledWith('a', 'dir')
    expect(skills).not.toHaveBeenCalled()
    expect(await ids('Skill:')).toEqual(['ac', 'ad'])
    expect(files).toHaveBeenCalledTimes(1)
    expect(await ids('File:a')).toEqual(['a'])
    expect(await ids('a')).toEqual(['a', 'ac', 'ab', 'ad'])
  })
})
