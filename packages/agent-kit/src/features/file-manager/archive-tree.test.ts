/** 防回归：包内虚拟目录不能前缀串目录、重复文件夹，解压全部不能误带当前目录前缀。 */
import { describe, expect, it } from 'vitest'
import { archiveChildren, archiveExtraction } from './archive-tree'

describe('压缩包目录浏览', () => {
  it('合成隐式目录并合并显式目录，目录优先排序', () => {
    const entries = [
      { name: 'data/a.txt', size: 3, isDir: false },
      { name: 'data/', size: 0, isDir: true },
      { name: 'root.txt', size: 1, isDir: false },
      { name: 'data/b.txt', size: 2, isDir: false }
    ]
    expect(archiveChildren(entries, '').map(n => [n.path, n.isDir])).toEqual([['data', true], ['root.txt', false]])
    expect(archiveChildren(entries, 'data').map(n => n.name)).toEqual(['a.txt', 'b.txt'])
  })
  it('按完整路径段过滤，兼容反斜杠且不显示恶意路径', () => {
    const entries = ['foo/a', 'foobar/b', 'foo\\sub\\c', '../bad', '/absolute', 'C:\\bad'].map(name => ({ name, size: 1, isDir: false }))
    expect(archiveChildren(entries, 'foo').map(n => n.path)).toEqual(['foo/sub', 'foo/a'])
    expect(archiveChildren(entries, '').map(n => n.path)).toEqual(['foo', 'foobar'])
  })
  it('解压全部、当前目录与选中项使用独立且明确的作用范围', () => {
    expect(archiveExtraction('all', 'data', new Set(['data/a']))).toEqual({})
    expect(archiveExtraction('directory', 'data', new Set())).toEqual({ files: ['data'], stripPrefix: 'data' })
    expect(archiveExtraction('selected', 'data', new Set(['data/a']))).toEqual({ files: ['data/a'], stripPrefix: 'data' })
    expect(() => archiveExtraction('selected', '', new Set())).toThrow()
  })
})
