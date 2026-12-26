/**
 * 防止组内失败使整个过程折叠条标红或在收起时显示失败数，同时保留思考态动效和工具卡头部布局。
 *
 * 两处的停止钮都是 `size-5`（20px），与工具标题行文字行高一致，图标在按钮内居中。分组抬头里的停止钮
 * 必须落在展开 / 折叠箭头左侧，且不能嵌真 `<button>`（触发区本身是 `<button>`）。
 *
 * 静态渲染只检查布局约束，不把类名断言当成浏览器像素验证；无需 DOM 环境。
 */
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { TurnStepGroup } from './TurnStepGroup'

const turnStepGroupSource = readFileSync(new URL('./TurnStepGroup.tsx', import.meta.url), 'utf8')
const autoHideScrollbarSource = readFileSync(
  new URL('../../shared/components/AutoHideScrollbar.tsx', import.meta.url),
  'utf8'
)

// 贴底滚动要量真实 DOM，静态渲染里给一份空实现即可
vi.mock('use-stick-to-bottom', () => ({
  useStickToBottom: () => ({
    scrollRef: { current: null },
    contentRef: { current: null },
    scrollToBottom: async () => {},
    stopScroll: () => {}
  })
}))

describe('过程折叠条抬头与工具卡头部同一套居中', () => {
  it('停止钮落在展开 / 折叠箭头左侧，且不嵌套原生 button', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <TurnStepGroup
          label="执行命令"
          active
          live
          onStop={() => {}}
        >
          <div>step</div>
        </TurnStepGroup>
      </TooltipProvider>
    )
    const stop = html.match(/<span\b[^>]*role="button"[^>]*aria-label="停止"[^>]*>([\s\S]*?)<\/span>/)
    expect(stop).not.toBeNull()
    expect(stop![0]).toContain('size-5')
    expect(stop![0]).toContain('shrink-0')
    const icon = stop![1]!.match(/<svg\b[^>]*>/)?.[0]
    expect(icon).toContain('size-3')
    expect(icon).toContain('text-destructive')
    expect(icon).not.toContain('self-end')
    expect(icon).not.toContain('translate-')
    // 停止钮必须在展开 / 折叠箭头（ChevronRight）之前
    const chevronAt = html.indexOf('lucide-chevron-right')
    const stopAt = html.indexOf('aria-label="停止"')
    expect(chevronAt).toBeGreaterThan(-1)
    expect(stopAt).toBeGreaterThan(-1)
    expect(stopAt).toBeLessThan(chevronAt)
    // 分组抬头里没有嵌套原生 <button> 的停止钮（触发区本身是 button）
    expect(html).not.toMatch(/<button\b[^>]*>[\s\S]*?<button\b/)
  })

  it('工具调用组内容区显示滚动条，同时保留箭头 pill 和原生滚动', () => {
    expect(turnStepGroupSource).toContain('<AutoHideScrollbar')
    expect(turnStepGroupSource).toContain('max-h-64 overflow-y-auto pr-10')
    expect(turnStepGroupSource).not.toContain('no-scrollbar')
    // 滚动条只在手动滚动时出现：空闲透明、滚动中显色，由 data-scrolling 驱动
    expect(autoHideScrollbarSource).toContain('data-scrolling={scrolling')
    expect(autoHideScrollbarSource).toContain('[&::-webkit-scrollbar-thumb]:bg-transparent')
    expect(autoHideScrollbarSource).toContain('[&[data-scrolling=true]::-webkit-scrollbar-thumb]:bg-muted-foreground/35')
    expect(autoHideScrollbarSource).toContain('onScroll={handleScroll}')
    const html = renderToStaticMarkup(
      <TurnStepGroup label="执行命令" turnDone><span>step</span></TurnStepGroup>
    )
    expect(html.match(/data-slot="trace-collapsible-trigger"/g)).toHaveLength(1)
    expect(html).toMatch(/data-slot="trace-collapsible-content-inner".*data-slot="trace".*>step</s)
    expect(html.match(/\bborder-l\b/g)).toHaveLength(1)
    expect(turnStepGroupSource).not.toContain('[scrollbar-gutter:stable]')
    expect(turnStepGroupSource).toContain('absolute right-3 top-1/2')
    expect(turnStepGroupSource).toContain("aria-label={tr('滚动到顶部')}")
    expect(turnStepGroupSource).toContain("aria-label={tr('滚动到底部')}")
    expect(turnStepGroupSource).toContain('scrollToTop')
    expect(turnStepGroupSource).toContain("scrollToBottom('smooth')")
  })

  it('组内已有步骤失败但任务仍在执行时，抬头继续显示运行中', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="正在工作…" active live failedCount={1}>
        <span>failed step, next step still running</span>
      </TurnStepGroup>
    )
    expect(html).toContain('data-status="running"')
    expect(html).not.toContain('data-status="error"')
  })

  it('整轮完成后组标题显示圆圈对勾，不沿用最后一个命令图标', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="已工作 27 秒" turnDone tool={{ toolName: 'run_command' }}>
        <span>step</span>
      </TurnStepGroup>
    )
    expect(html).toContain('lucide-circle-check')
  })

  it('展开时正在工作标题左侧不显示动效，也不保留图标占位', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="执行命令" live active defaultOpen tool={{ toolName: 'run_command' }}>
        <span>step</span>
      </TurnStepGroup>
    )
    expect(html).toMatch(/正在工作…|Working…/)
    const beforeTitle = html.split('data-slot="trace-title"')[0]
    expect(beforeTitle).not.toContain('data-slot="trace-icon"')
    expect(beforeTitle).not.toContain('<canvas')
  })

  it('折叠状态下的思考分组仍显示 Thinking Orb', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="正在思考…" active thinking live failedCount={1} preview={{ text: '分析中', lineKey: 1 }}>
        <span>reasoning</span>
      </TurnStepGroup>
    )
    expect(html).toContain('<canvas')
    expect(html).not.toMatch(/1(?: 项失败| failed)/)
  })

  it('以思考结束的分组标题前不显示对号或图标占位', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="Thinking process" thinking stepCount={8}>
        <span>reasoning</span>
      </TurnStepGroup>
    )
    expect(html).toContain('Thinking process')
    expect(html.split('Thinking process')[0]).not.toContain('data-slot="trace-icon"')
  })

  it('折叠后只显示步骤总数，已完成的组保持正常图标和颜色', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="已工作 27 秒" turnDone stepCount={4} failedCount={2}>
        <span>steps</span>
      </TurnStepGroup>
    )
    expect(html).toMatch(/4(?: 个步骤| steps)/)
    expect(html).not.toMatch(/2(?: 项失败| failed)/)
    expect(html).toContain('lucide-circle-check')
    expect(html).not.toContain('lucide-circle-alert')
    expect(html).not.toContain('data-status="error"')
  })

  it('展开时在步骤总数旁显示失败数，组头仍保持正常状态', () => {
    const html = renderToStaticMarkup(
      <TurnStepGroup label="执行命令" defaultOpen stepCount={4} failedCount={2}>
        <span>steps</span>
      </TurnStepGroup>
    )
    expect(html).toMatch(/4(?: 个步骤| steps)/)
    expect(html).toMatch(/2(?: 项失败| failed)/)
    expect(html).not.toContain('data-status="error"')
    expect(html).not.toContain('lucide-circle-alert')
  })
})
