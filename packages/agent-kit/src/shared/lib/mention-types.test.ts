/** 防止 @ 点名切换类型丢关键字、跨类型串结果，或技能独占列表头部。 */
import { describe, expect, it, vi } from 'vitest'
import { mentionInputToken, parseMentionQuery, searchMentionProviders, toggleMentionKind, type MentionKind } from './mention-types'

function hit(kind: MentionKind, id: string) {
  return { key: `${kind}:${id}`, kind, id, label: id, providerId: kind }
}

describe('@ 类型选择', () => {
  it('Tab 补全目录后可继续找文件和子目录，Enter 仍确认引用', async () => {
    const dir = hit('dir', 'src/api')
    expect(mentionInputToken('Folder:api', dir, true)).toBe('@src/api/')
    expect(mentionInputToken('api', dir, false)).toBeNull()
    expect(mentionInputToken('api', hit('file', 'api.ts'), false)).toBeNull()
    const token = mentionInputToken('my', hit('dir', 'my files/@kit'), true)!
    const search = vi.fn(async () => ({ entries: [] }))
    const skills = vi.fn(async () => ({ entries: [] }))
    await searchMentionProviders([{ id: 'files', kinds: ['file', 'dir'], search },
      { id: 'skills', kinds: ['skill'], search: skills }], token.slice(1))
    expect(search).toHaveBeenCalledWith('./my files/@kit/', undefined)
    expect(skills).not.toHaveBeenCalled()
  })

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
