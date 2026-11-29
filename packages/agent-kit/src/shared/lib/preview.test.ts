/**
 * 防回归：文件预览的类型判定口径。
 *
 * 这条测试钉住两件事：
 * - binary（pdf / zip / exe …）既不能预览也不能编辑 → 打开入口要 toast 拒绝；
 * - 普通源码（ts / js / json，`previewKindOf` 返回 null）虽然不在「预览」集合里，但
 *   能按文本读写 → 必须照常打开编辑器，不能被 binary 那条拦截误伤。
 */
import { describe, expect, it } from 'vitest'
import {
  canOpenInPreview,
  isEditable,
  isPreviewable,
  previewKindOf
} from './preview'

describe('previewKindOf', () => {
  it('pdf 归为 binary（不支持预览）', () => {
    expect(previewKindOf('doc.pdf')).toBe('binary')
  })

  it('扩展名大小写无关', () => {
    expect(previewKindOf('README.MD')).toBe('markdown')
    expect(previewKindOf('shot.PNG')).toBe('image')
  })

  it('普通源码返回 null（可编辑，不可预览）', () => {
    expect(previewKindOf('index.ts')).toBeNull()
    expect(previewKindOf('data.json')).toBeNull()
  })
})

describe('canOpenInPreview', () => {
  it('binary 被拒', () => {
    expect(canOpenInPreview('binary')).toBe(false)
  })

  it('可预览类型放行', () => {
    expect(canOpenInPreview('image')).toBe(true)
    expect(canOpenInPreview('svg')).toBe(true)
    expect(canOpenInPreview('video')).toBe(true)
    expect(canOpenInPreview('audio')).toBe(true)
    expect(canOpenInPreview('markdown')).toBe(true)
    expect(canOpenInPreview('html')).toBe(true)
  })

  it('普通源码（null）放行编辑，不被误伤', () => {
    expect(isPreviewable(null)).toBe(false)
    expect(isEditable(null)).toBe(true)
    expect(canOpenInPreview(null)).toBe(true)
  })
})
