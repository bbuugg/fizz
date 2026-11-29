/**
 * 防止工具调用头部再次混用居中、顶部对齐和 translate 位移，造成标题、路径、状态高低不齐。
 * 停止按钮要检查内部 SVG：外层贴底不代表居中在 24px 热区内的红色方框也贴底。
 * 静态渲染只检查布局约束，不把类名断言当成浏览器像素验证；无需 DOM 环境。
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

describe('工具调用头部底部对齐', () => {
  beforeEach(() => {
    viewport.mobile = false
  })

  it.each([false, true])('执行中的停止图标在按钮内部也贴底，保留点击热区（mobile=%s）', (mobile) => {
    viewport.mobile = mobile
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Tool>
          <ToolHeader
            title="执行命令"
            type="tool-shell"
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
    expect(icon).toContain('self-end')
    expect(icon).toContain('size-3')
    expect(icon).toContain('text-destructive')
    expect(icon).not.toContain('translate-')
  })

  it.each([false, true])('桌面 / 手机（mobile=%s）的图标、标题明细和操作区统一底部对齐', (mobile) => {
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
    const actions = classLists.find((classes) => classes.includes('h-5') && classes.includes('gap-2'))

    for (const classes of [row, content, labels, actions]) {
      expect(classes).toContain('items-end')
      expect(classes).not.toContain('items-center')
      expect(classes).not.toContain('items-start')
    }
    expect(html).not.toContain('translate-y-')
    expect(html).toContain('/workspace/src/App.tsx')
    expect(html).toContain('+2')
    expect(html).toContain('−1')
    expect(html).toContain('role="img"')
  })
})
