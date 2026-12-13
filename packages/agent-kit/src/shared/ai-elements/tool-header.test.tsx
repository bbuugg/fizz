/**
 * 防止工具调用头部再次混用对齐方式或换行，造成标题、路径、状态与停止图标高低不齐。
 * 停止按钮要检查内部 SVG：所有控件和图标都应在一行中垂直居中。
 * 静态渲染只检查布局约束，不把类名断言当成浏览器像素验证；无需 DOM 环境。
 * 同时防止手机端工具名再次落入全文弹窗热区：工具名与右侧箭头应控制同一张卡。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { DiffStat } from '@fizz/agent-kit/features/git/FileDiffView'
import { Tool, ToolHeader } from './tool'

const viewport = vi.hoisted(() => ({ mobile: false }))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({
  useIsMobile: () => viewport.mobile
}))

describe('工具调用头部单行居中对齐', () => {
  beforeEach(() => {
    viewport.mobile = false
  })

  it.each([false, true])('工具名与箭头控制同一卡片，中间明细独立显示全文（mobile=%s）', (mobile) => {
    viewport.mobile = mobile
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Tool>
          <ToolHeader
            title="执行命令"
            type="tool-run_command"
            state="input-available"
            detail="$ npm run typecheck"
          />
        </Tool>
      </TooltipProvider>
    )
    const triggers = Array.from(html.matchAll(/<button\b[^>]*data-slot="collapsible-trigger"[^>]*>[\s\S]*?<\/button>/g), (match) => match[0])
    expect(triggers).toHaveLength(2)
    expect(triggers[0]).toContain('执行命令')
    expect(triggers[1]).toContain('aria-label="展开 / 收起"')
    expect(triggers.map((trigger) => trigger.match(/aria-expanded="([^"]*)"/)?.[1])).toEqual(['false', 'false'])
    if (mobile) {
      const detailStart = html.indexOf('role="button"')
      const detailEnd = html.indexOf('$ npm run typecheck', detailStart)
      expect(detailStart).toBeGreaterThan(html.indexOf('执行命令</span>'))
      expect(detailEnd).toBeGreaterThan(detailStart)
      expect(html.slice(detailStart, detailEnd)).not.toContain('执行命令')
    }
  })

  it.each([false, true])('执行中的停止图标在按钮热区内居中，保留点击热区（mobile=%s）', (mobile) => {
    viewport.mobile = mobile
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Tool>
          <ToolHeader
            title="执行命令"
            type="tool-run_command"
            state="input-available"
            detail="$ npm run typecheck"
            onStop={() => {}}
            stopLabel="停止当前命令"
          />
        </Tool>
      </TooltipProvider>
    )
    const stop = html.match(/<button\b[^>]*aria-label="停止当前命令"[^>]*>([\s\S]*?)<\/button>/)
    expect(stop).not.toBeNull()
    expect(stop![0]).toContain('size-6')
    const icon = stop![1]!.match(/<svg\b[^>]*>/)?.[0]
    expect(icon).toContain('size-3')
    expect(icon).toContain('text-destructive')
    expect(icon).not.toContain('self-end')
    expect(icon).not.toContain('translate-')
  })

  it.each([false, true])('桌面 / 手机（mobile=%s）的图标、标题明细和操作区单行居中对齐', (mobile) => {
    viewport.mobile = mobile
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Tool>
          <ToolHeader
            title="编辑文件"
            type="tool-edit"
            state="output-error"
            detail="/workspace/src/App.tsx"
            detailAction={{ label: '打开文件', run: () => {} }}
            detailExtra={<DiffStat adds={2} dels={1} />}
            onStop={() => {}}
          />
        </Tool>
      </TooltipProvider>
    )

    const classLists = Array.from(html.matchAll(/class="([^"]*)"/g), (match) => match[1]!.split(/\s+/))
    const row = classLists.find((classes) => classes.includes('group/row'))
    const content = classLists.find((classes) => classes.includes('w-full') && classes.includes('gap-2'))
    const labels = classLists.find((classes) => classes.includes('flex-1') && classes.includes('gap-2'))
    const actions = classLists.find((classes) => classes.includes('h-6') && classes.includes('gap-2'))

    for (const classes of [row, content, labels, actions]) {
      expect(classes).toContain('items-center')
      expect(classes).not.toContain('items-start')
      expect(classes).not.toContain('items-end')
    }
    expect(row).not.toContain('flex-col')
    expect(content).not.toContain('flex-col')
    expect(html).not.toContain('translate-y-')
    expect(html).toContain('/workspace/src/App.tsx')
    expect(html).toContain('+2')
    expect(html).toContain('−1')
    expect(html).toContain('role="img"')
  })
})
