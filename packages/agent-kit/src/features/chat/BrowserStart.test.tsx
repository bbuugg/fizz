/** 防止新标签页重复铺满全部历史、状态栏常驻零计数或观察模式下出现可操作的导航入口。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { BrowserStart } from './BrowserStart'
import { BrowserStatus } from './BrowserToolbar'

function renderStart(expanded: boolean, disabled = false) {
  return renderToStaticMarkup(
    <BrowserStart
      projects={[]}
      stars={[]}
      history={Array.from({ length: 6 }, (_, index) => `https://example.org/path/${index}`)}
      expanded={expanded}
      disabled={disabled}
      navigate={vi.fn()}
      clear={vi.fn()}
      showAll={vi.fn()}
    />
  )
}

function renderStatus(errors: number, warnings: number) {
  return renderToStaticMarkup(
    <TooltipProvider>
      <BrowserStatus
        display={{ mode: 'desktop', width: 1280, height: 800, touch: false, scheme: null, systemScheme: 'light', dpr: 1, quality: 80, fps: 15, idleMinutes: 0 }}
        control="shared"
        errors={errors}
        warnings={warnings}
        debug={false}
        setControl={vi.fn()}
        showAI={vi.fn()}
        showDisplay={vi.fn()}
        toggleDebug={vi.fn()}
      >
        {null}
      </BrowserStatus>
    </TooltipProvider>
  )
}

describe('浏览器面板', () => {
  it('首页显示前五条，展开显示完整列表，保留完整路径作为按钮名称', () => {
    const initial = renderStart(false)
    expect(initial).toContain('aria-label="https://example.org/path/4"')
    expect(initial).not.toContain('https://example.org/path/5')
    expect(initial).toMatch(/查看全部|View all/)
    const expanded = renderStart(true)
    expect(expanded).toContain('aria-label="https://example.org/path/5"')
    expect(expanded).not.toMatch(/查看全部|View all/)
  })

  it('只读时禁用历史链接', () => {
    const links = renderStart(false, true).match(/<button[^>]*aria-label="https:[^>]*>/g) ?? []
    expect(links).toHaveLength(5)
    for (const link of links) expect(link).toContain('disabled')
  })

  it('没有错误和警告时仍有开发者工具入口和控制权选择器', () => {
    const html = renderStatus(0, 0)
    expect(html).toContain('lucide-square-terminal')
    expect(html).toContain('data-slot="select-trigger"')
    expect(html).not.toMatch(/lucide-(circle-alert|triangle-alert)/)
  })

  it('只展示有记录的错误或警告', () => {
    expect(renderStatus(2, 0)).toContain('lucide-circle-alert')
    expect(renderStatus(2, 0)).not.toContain('lucide-triangle-alert')
    expect(renderStatus(0, 1)).toContain('lucide-triangle-alert')
    expect(renderStatus(0, 1)).not.toContain('lucide-circle-alert')
  })
})
