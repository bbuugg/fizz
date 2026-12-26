/**
 * 防回归：文件预览的类型判定口径。
 *
 * 这条测试钉住两件事：
 * - binary（pdf / zip / exe …）既不能预览也不能编辑 → 打开入口要 toast 拒绝；
 * - 普通源码（ts / js / json，`previewKindOf` 返回 null）虽然不在「预览」集合里，但
 *   能按文本读写 → 必须照常打开编辑器，不能被 binary 那条拦截误伤。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  canOpenInPreview,
  createSvgPreview,
  defaultFileViewMode,
  hasDualView,
  isEditable,
  isPreviewable,
  previewKindOf
} from './preview'

describe('文件新标签默认模式', () => {
  it.each(['index.ts', 'package-lock.json', '.env', 'notes.txt', 'script.sh'])('%s 默认编辑，不与支持预览切换混为一谈', (name) => {
    expect(defaultFileViewMode(previewKindOf(name))).toBe('edit')
  })
  it.each(['readme.md', 'index.html', 'logo.svg', 'photo.png', 'clip.mp4', 'sound.mp3'])('%s 默认展示渲染/媒体预览', (name) => {
    expect(defaultFileViewMode(previewKindOf(name))).toBe('preview')
  })
})

// 防回归：SVG 源码预览必须使用当前编辑内容，并允许调用方释放旧 URL。
it('SVG 预览从当前源码创建图片 Blob，清理时撤销 URL', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:svg-preview')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  try {
    const content = '<svg xmlns="http://www.w3.org/2000/svg"><text>编辑后</text></svg>'
    const preview = createSvgPreview(content)
    const blob = create.mock.calls[0]![0] as Blob
    expect(blob.type).toBe('image/svg+xml')
    expect(await blob.text()).toBe(content)
    expect(preview.url).toBe('blob:svg-preview')
    preview.dispose()
    expect(revoke).toHaveBeenCalledWith('blob:svg-preview')
  } finally {
    vi.restoreAllMocks()
  }
})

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

describe('hasDualView', () => {
  it('所有可编辑文本（含普通源码）都支持预览 / 编辑切换', () => {
    expect(hasDualView(null)).toBe(true)
    expect(hasDualView('markdown')).toBe(true)
    expect(hasDualView('html')).toBe(true)
    expect(hasDualView('svg')).toBe(true)
  })

  it('纯媒体 / 二进制没有编辑形态', () => {
    expect(hasDualView('image')).toBe(false)
    expect(hasDualView('video')).toBe(false)
    expect(hasDualView('binary')).toBe(false)
  })
})
