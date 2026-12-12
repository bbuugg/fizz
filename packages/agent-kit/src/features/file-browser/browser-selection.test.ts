/**
 * 防回归：共享选中语义（单选 / Ctrl 切换 / Shift 连选）、隐藏过滤、批量重命名命名。
 *
 * 这三条以前在本地与 SFTP 各有一份手抄实现，SFTP 直接缺了 Shift 连选；抽成纯函数后
 * 任何一端改坏都会在这里红。
 */
import { describe, expect, it } from 'vitest'
import {
  applySelection,
  batchRenameName,
  visibleEntriesOf
} from './browser-selection'
import type { BrowserEntry } from './browser-types'

const entry = (name: string, extra?: Partial<BrowserEntry>): BrowserEntry => ({
  name,
  path: `/d/${name}`,
  isDir: false,
  size: 0,
  mtime: 0,
  ...extra
})

const list = ['/d/a', '/d/b', '/d/c', '/d/d']

describe('applySelection', () => {
  it('普通点击只选中自己', () => {
    const result = applySelection(list, new Set(['/d/b']), '/d/b', '/d/c', {
      ctrlKey: false,
      metaKey: false,
      shiftKey: false
    })
    expect([...result.selected]).toEqual(['/d/c'])
    expect(result.anchor).toBe('/d/c')
  })

  it('Ctrl / ⌘ 切换单项，锚点跟着走', () => {
    const result = applySelection(list, new Set(['/d/a']), '/d/a', '/d/b', {
      ctrlKey: true,
      metaKey: false,
      shiftKey: false
    })
    expect([...result.selected]).toEqual(['/d/a', '/d/b'])
    expect(result.anchor).toBe('/d/b')

    const removed = applySelection(list, result.selected, result.anchor, '/d/a', {
      ctrlKey: true,
      metaKey: false,
      shiftKey: false
    })
    expect([...removed.selected]).toEqual(['/d/b'])
  })

  it('Shift 从锚点连选，锚点保持不变', () => {
    const result = applySelection(list, new Set(['/d/b']), '/d/b', '/d/d', {
      ctrlKey: false,
      metaKey: false,
      shiftKey: true
    })
    expect([...result.selected]).toEqual(['/d/b', '/d/c', '/d/d'])
    expect(result.anchor).toBe('/d/b')
  })

  it('锚点不在当前列表里时退化为单选', () => {
    const result = applySelection(list, new Set(), '/other/x', '/d/c', {
      ctrlKey: false,
      metaKey: false,
      shiftKey: true
    })
    expect([...result.selected]).toEqual(['/d/c'])
    expect(result.anchor).toBe('/d/c')
  })
})

describe('visibleEntriesOf', () => {
  it('隐藏开关关着时藏掉 . 开头与显式 hidden 的项', () => {
    const entries = [entry('a'), entry('.env'), entry('b', { hidden: true })]
    expect(visibleEntriesOf(entries, false).map((e) => e.name)).toEqual(['a'])
    expect(visibleEntriesOf(entries, true).map((e) => e.name)).toEqual(['a', '.env', 'b'])
  })
})

describe('batchRenameName', () => {
  it('保留扩展名，隐藏文件不拆扩展名', () => {
    expect(batchRenameName('/d/photo.png', '照片', 1)).toBe('照片 (1).png')
    expect(batchRenameName('/d/.env', '配置', 2)).toBe('配置 (2)')
    expect(batchRenameName('/d/README', '文档', 3)).toBe('文档 (3)')
  })
})
