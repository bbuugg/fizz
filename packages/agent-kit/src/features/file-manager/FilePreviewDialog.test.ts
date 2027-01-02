/**
 * 文件预览弹窗的高度不能写死成 46rem：内容短的文件（音频 / 小图 / 短文本 / 少量条目
 * 的压缩包 / 提示页）底部会空出一大片。弹窗改用 `max-h` 随内容收缩，只有 iframe /
 * 插件预览这类需要确定高度的内容才给固定视口高度。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('FilePreviewDialog 高度', () => {
  it('外壳按内容自适应（max-h），仅视口型预览固定内容区高度', () => {
    const source = readFileSync(new URL('./FilePreviewDialog.tsx', import.meta.url), 'utf8')
    expect(source).toContain('flex max-h-[min(46rem,88dvh)] flex-col')
    expect(source).not.toContain('flex h-[min(46rem,88dvh)] flex-col')
    expect(source).toContain('fillsViewport')
    expect(source).toContain('h-[min(32rem,64dvh)]')
  })
})
