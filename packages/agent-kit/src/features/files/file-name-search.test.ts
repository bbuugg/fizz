/**
 * 防回归：文件面板文件名搜索的「搜索范围」过滤必须按目录边界截断（`src` 不能带进
 * `src-old`），高亮下标要同时支持连续子串与子序列（`fpnl` → `FilesPanel`）。
 */
import { describe, expect, it } from 'vitest'
import type { FsSearchHit } from '@fizz/contracts/agent-api'
import { fileNameHighlightIndices, filterFileNameHitsByScope } from './file-name-search'

const ENTRIES: FsSearchHit[] = [
  { path: 'src/index.ts', name: 'index.ts', kind: 'file' },
  { path: 'src/lib/a.ts', name: 'a.ts', kind: 'file' },
  { path: 'src', name: 'src', kind: 'dir' },
  { path: 'src-old/index.ts', name: 'index.ts', kind: 'file' },
  { path: 'package.json', name: 'package.json', kind: 'file' }
]

describe('filterFileNameHitsByScope', () => {
  it('空范围原样返回全部', () => {
    expect(filterFileNameHitsByScope(ENTRIES, '')).toEqual(ENTRIES)
  })

  it('按归一化后的目录前缀过滤，不带入同前缀的兄弟目录', () => {
    expect(filterFileNameHitsByScope(ENTRIES, './src/')).toEqual(ENTRIES.slice(0, 3))
  })
})

describe('fileNameHighlightIndices', () => {
  it('优先标出连续子串', () => {
    expect(fileNameHighlightIndices('FilesPanel.tsx', 'panel')).toEqual([5, 6, 7, 8, 9])
  })

  it('没有连续子串时按子序列标字', () => {
    expect(fileNameHighlightIndices('FilesPanel', 'fpnl')).toEqual([0, 5, 7, 9])
  })

  it('不匹配时返回空数组', () => {
    expect(fileNameHighlightIndices('index.ts', 'zzz')).toEqual([])
    expect(fileNameHighlightIndices('index.ts', '  ')).toEqual([])
  })
})
