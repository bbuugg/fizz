/**
 * 这条测试防的是「右键编辑」入口的判定回归：
 *
 * - 源码 / markdown / html / svg 必须能编辑（svg 在列表里是图片，但它本身是文本）；
 * - 未知扩展名按普通文本处理（与工作区文件面板同一口径）；
 * - 图片 / 压缩包这些二进制不能进 Monaco（写回去会把文件弄坏）。
 */
import { describe, expect, it } from 'vitest'
import { canEditText, kindOf } from './file-kind'

const canEdit = (name: string): boolean => canEditText(name, kindOf(name, false))

describe('canEditText', () => {
  it('源码 / 文本 / markdown / html 可编辑', () => {
    expect(canEdit('a.ts')).toBe(true)
    expect(canEdit('README.md')).toBe(true)
    expect(canEdit('index.html')).toBe(true)
    expect(canEdit('notes.txt')).toBe(true)
    expect(canEdit('.env')).toBe(true)
  })

  it('svg 虽然按图片预览，但可以编辑', () => {
    expect(canEdit('icon.svg')).toBe(true)
  })

  it('未知扩展名按普通文本处理', () => {
    expect(canEdit('App.vue')).toBe(true)
    expect(canEdit('Makefile')).toBe(true)
  })

  it('TAR 别名进入归档预览而非文本编辑，防止二进制被写坏', () => {
    expect(kindOf('backup.txz', false)).toBe('archive')
    expect(kindOf('backup.tbz', false)).toBe('archive')
    expect(kindOf('backup.TBZ2', false)).toBe('archive')
    expect(canEdit('backup.txz')).toBe(false)
  })

  it('图片 / 压缩包 / 可执行文件不可编辑', () => {
    expect(canEdit('a.png')).toBe(false)
    expect(canEdit('a.zip')).toBe(false)
    expect(canEdit('a.exe')).toBe(false)
  })
})
