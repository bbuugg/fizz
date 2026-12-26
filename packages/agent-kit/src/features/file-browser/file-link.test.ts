/** 防止同名目录被当成快捷方式、真实链接丢失优先级，以及跨目录互链被无限展开。 */
import { describe, expect, it } from 'vitest'
import { hasLinkBadge, isBrowseDirectory, linkKind, linkLabel, repeatsAncestor } from './file-link'

describe('文件面板链接分类', () => {
  const entry = { name: 'sample.LNK', path: 'sample.LNK' }
  it('扩展名不分大小写，目录排除，真实软链接优先', () => {
    expect(linkKind(entry)).toBe('lnk')
    expect(linkKind({ ...entry, name: 'Web.Url' })).toBe('url')
    expect(linkKind({ ...entry, name: 'Web.url.txt' })).toBeUndefined()
    expect(linkKind({ ...entry, isDir: true })).toBeUndefined()
    expect(linkKind({ ...entry, type: 'dir' })).toBeUndefined()
    expect(linkKind({ ...entry, isLink: true })).toBe('symlink')
  })
  it('浏览和另存为可识别 SFTP 目录链接，不改变递归操作依赖的原始类型', () => {
    const dir = { ...entry, isDir: false, isLink: true, linkInfo: { state: 'ok' as const, isDir: true } }
    expect(isBrowseDirectory(dir)).toBe(true)
    expect(dir.isDir).toBe(false)
    expect(isBrowseDirectory({ ...dir, linkInfo: { state: 'loop' } })).toBe(false)
    expect(isBrowseDirectory({ ...dir, isLink: false })).toBe(false)
  })
  it('硬链接保留普通文件操作，没有可跳转的唯一目标；目录的 nlink 不算', () => {
    const file = { name: 'note', path: 'note', nlink: 2 }
    expect(hasLinkBadge(file)).toBe(true)
    expect(linkLabel(file)).toBe('硬链接')
    expect(linkKind(file)).toBeUndefined()
    expect(hasLinkBadge({ ...file, type: 'dir' })).toBe(false)
    expect(hasLinkBadge({ ...file, nlink: 1 })).toBe(false)
    expect(linkLabel({ ...file, isLink: true, junction: true })).toBe('Windows 目录联接')
  })
  it('只比较当前展开分支的祖先及其实际目标', () => {
    const child = { ...entry, linkInfo: { state: 'ok' as const, path: 'data' } }
    expect(repeatsAncestor(child, [{ ...entry, path: 'data' }])).toBe(true)
    expect(repeatsAncestor(child, [{ ...child, path: 'alias' }])).toBe(true)
    expect(repeatsAncestor(child, [{ ...entry, path: 'data2' }])).toBe(false)
  })
})
