/** 防回归：截图用缩略图轮播而非 select，工具只有图标且有无障碍名称，标注默认打开且没有关闭开关。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '@fizz/i18n'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { BrowserGallery } from './BrowserGallery'
import { BrowserScreenshotNav } from './BrowserScreenshotNav'

beforeEach(() => { setLanguage('zh') })

const shots = ['data:image/png;base64,first', 'data:image/png;base64,second', 'data:image/png;base64,third']
const renderGallery = () => renderToStaticMarkup(
  <TooltipProvider>
    <BrowserGallery shots={shots} add={vi.fn()} remove={vi.fn()} attach={vi.fn()} onClose={vi.fn()} />
  </TooltipProvider>,
)

describe('浏览器截图工具与导航', () => {
  it('截图不使用 select，展示可直接选择的缩略图、计数、前后按钮', () => {
    const html = renderGallery()
    expect(html).not.toContain('select-trigger')
    expect(html).not.toContain('role="combobox"')
    expect(html).toContain('aria-roledescription="carousel"')
    expect(html).toContain('aria-label="上一张截图"')
    expect(html).toContain('aria-label="下一张截图"')
    expect(html).toContain('aria-label="截图 #3" aria-current="true"')
    expect(html).toContain('aria-label="截图 #1"')
    expect(html).toContain('role="status"')
  })

  it('四颗模式工具为图标按钮，默认选中标注且保留画布 / 标注工具', () => {
    const html = renderGallery()
    for (const label of ['标注', '左右对比', '滑块对比', '差异高亮']) {
      expect(html).toContain(`aria-label="${label}"`)
      expect(html).not.toContain(`>${label}</`)
    }
    const annotateButton = html.match(/<button[^>]*aria-label="标注"[^>]*>/)?.[0]
    expect(annotateButton).toContain('aria-pressed="true"')
    expect(annotateButton).not.toContain('aria-disabled="true"')
    expect(html).toContain('<canvas')
    expect(html).toContain('touch-none')
    expect(html).toContain('aria-label="矩形"')
    expect(html).not.toContain('关闭标注')
  })

  it('单张截图不铺重复缩略图，前后导航不可操作', () => {
    const html = renderToStaticMarkup(<TooltipProvider>
      <BrowserScreenshotNav shots={shots.slice(0, 1)} index={0} title="截图" onChange={vi.fn()} />
    </TooltipProvider>)
    expect(html).not.toContain('data-slot="carousel-item"')
    const controls = html.match(/<button[^>]*aria-label="[上下]一张截图"[^>]*>/g)
    expect(controls).toHaveLength(2)
    for (const control of controls!) expect(control).toContain('aria-disabled="true"')
  })

  it('导航名称与缩略图位置提供英文文案', () => {
    setLanguage('en')
    const html = renderToStaticMarkup(<TooltipProvider>
      <BrowserScreenshotNav shots={shots} index={1} title="Screenshot" onChange={vi.fn()} />
    </TooltipProvider>)
    expect(html).toContain('aria-label="Screenshot navigation"')
    expect(html).toContain('aria-label="Previous screenshot"')
    expect(html).toContain('aria-label="Slide 2 of 3"')
    expect(html).toContain('aria-label="Screenshot #2" aria-current="true"')
  })
})
