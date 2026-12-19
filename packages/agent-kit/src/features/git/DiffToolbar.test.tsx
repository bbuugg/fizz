/** 防回归：并排视图的折行按钮不能再被禁用，选中态与辅助文案必须跟随实际折行偏好。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { DiffToolbar } from './DiffToolbar'

vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string) => text
}))

describe('并排视图折行按钮', () => {
  it.each([false, true])('两种视图都可以切换折行（wrap=%s）', (wrap) => {
    for (const viewMode of ['unified', 'split'] as const) {
      const label = wrap ? '关闭自动折行' : '自动折行'
      const html = renderToStaticMarkup(
        <TooltipProvider>
          <DiffToolbar
            viewMode={viewMode}
            onViewModeChange={() => {}}
            wrap={wrap}
            onToggleWrap={() => {}}
            singleGutter={false}
            onToggleSingleGutter={() => {}}
            gapCount={0}
            allExpanded={false}
            onToggleAll={() => {}}
          />
        </TooltipProvider>
      )
      const button = html.match(new RegExp(`<button\\b[^>]*aria-label="${label}"[^>]*>`))?.[0]
      expect(button).toBeDefined()
      expect(button).not.toMatch(/\bdisabled(?:=|\s|>)/)
      expect(button).toContain(`aria-pressed="${wrap}"`)
      expect(html).not.toContain('并排视图固定折行')
    }
  })

  it('单列行号开关只在统一视图出现，选中态跟随偏好', () => {
    const unified = renderToStaticMarkup(
      <TooltipProvider>
        <DiffToolbar
          viewMode="unified"
          onViewModeChange={() => {}}
          wrap={false}
          onToggleWrap={() => {}}
          singleGutter
          onToggleSingleGutter={() => {}}
          gapCount={0}
          allExpanded={false}
          onToggleAll={() => {}}
        />
      </TooltipProvider>
    )
    const button = unified.match(/<button\b[^>]*aria-label="切换为双列行号"[^>]*>/)?.[0]
    expect(button).toBeDefined()
    expect(button).toContain('aria-pressed="true"')

    const split = renderToStaticMarkup(
      <TooltipProvider>
        <DiffToolbar
          viewMode="split"
          onViewModeChange={() => {}}
          wrap={false}
          onToggleWrap={() => {}}
          singleGutter
          onToggleSingleGutter={() => {}}
          gapCount={0}
          allExpanded={false}
          onToggleAll={() => {}}
        />
      </TooltipProvider>
    )
    expect(split).not.toContain('切换为双列行号')
    expect(split).not.toContain('切换为单列行号')
  })

  it('工具栏操作统一使用 28px 点击区与 16px 图标', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DiffToolbar
          viewMode="unified"
          onViewModeChange={() => {}}
          wrap={false}
          onToggleWrap={() => {}}
          singleGutter={false}
          onToggleSingleGutter={() => {}}
          gapCount={0}
          allExpanded={false}
          onToggleAll={() => {}}
          onOpenInFiles={() => {}}
        />
      </TooltipProvider>
    )
    const buttons = Array.from(html.matchAll(/<button\b[^>]*>/g), ([button]) => button)
    expect(buttons.length).toBeGreaterThan(0)
    const segmented = buttons.filter((button) => /aria-label="(?:统一视图|并排视图)"/.test(button))
    const actions = buttons.filter((button) => !segmented.includes(button))
    expect(actions.length).toBeGreaterThan(0)
    for (const button of actions) expect(button).toContain('size-7!')
    for (const button of segmented) expect(button).toContain('size-6!')
    expect(html).toContain('size-4')
  })

  it('提供跳转到文件面板编辑当前文件的操作', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <DiffToolbar
          viewMode="unified"
          onViewModeChange={() => {}}
          wrap={false}
          onToggleWrap={() => {}}
          singleGutter={false}
          onToggleSingleGutter={() => {}}
          gapCount={0}
          allExpanded={false}
          onToggleAll={() => {}}
          onOpenInFiles={() => {}}
        />
      </TooltipProvider>
    )
    expect(html).toContain('aria-label="在文件面板中打开并编辑"')
  })
})
