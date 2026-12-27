// 防回归：支持原生 Sanitizer 的浏览器不额外加载库；异步净化不能回写旧内容或已卸载页面。
import { describe, expect, it, vi } from 'vitest'
import { setPreviewHtml, previewAttributes } from './safe-html'
describe('safe HTML preview', () => {
  it('有原生 setHTML 时直接以白名单插入，不走 fallback', async () => {
    const setHTML = vi.fn()
    const fallback = vi.fn(async () => 'safe')
    await setPreviewHtml({ setHTML } as unknown as HTMLElement, '<p>hello</p>', () => true, fallback)
    expect(setHTML).toHaveBeenCalledWith('<p>hello</p>', expect.objectContaining({ sanitizer: expect.objectContaining({ elements: expect.arrayContaining(['p']) }) }))
    expect(fallback).not.toHaveBeenCalled()
    expect(previewAttributes).not.toContain('style')
    expect(previewAttributes).not.toContain('id')
  })
  it('旧浏览器仅插入净化后的 HTML', async () => {
    const element = { innerHTML: '' } as HTMLElement
    await setPreviewHtml(element, '<script>bad()</script>', () => true, async () => '<p>safe</p>')
    expect(element.innerHTML).toBe('<p>safe</p>')
  })
  it('净化期间切换内容或卸载，不写入过期结果', async () => {
    const element = { innerHTML: 'new' } as HTMLElement
    await setPreviewHtml(element, 'old', () => false, async () => 'old')
    expect(element.innerHTML).toBe('new')
  })
})
