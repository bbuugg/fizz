/** 防回归：状态栏清单共用图标大标题，语义标题不退化为 span，操作区不被长标题挤掉。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { ListChecks } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { Popover, PopoverPanelHeader } from './popover'

describe('popover panel header', () => {
  it('renders a semantic heading with a decorative icon and roomy spacing', () => {
    const html = renderToStaticMarkup(<Popover>
      <PopoverPanelHeader icon={<ListChecks />} title="后台任务" />
    </Popover>)
    expect(html).toMatch(/<h2[^>]*>后台任务<\/h2>/)
    expect(html).toContain('text-sm font-medium text-foreground')
    expect(html).toContain('gap-2 px-3 py-3')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('size-4 shrink-0')
    expect(html).not.toContain('<button')
  })

  it('keeps actions outside the truncating heading and supports an already padded container', () => {
    const html = renderToStaticMarkup(<Popover>
      <PopoverPanelHeader icon={<ListChecks />} title="后台任务 · 8 项运行中" className="p-0"
        actions={<button type="button" aria-label="清空已结束">清空</button>} />
    </Popover>)
    expect(html).toContain('min-w-0 flex-1 truncate')
    expect(html).toMatch(/<\/h2><div class="flex shrink-0 items-center gap-1"><button/)
    expect(html).toContain('aria-label="清空已结束"')
    expect(html).toContain('p-0')
  })
})
