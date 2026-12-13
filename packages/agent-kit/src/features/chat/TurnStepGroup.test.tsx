/**
 * 防止过程折叠条（`TurnStepGroup`）抬头的右侧操作组与工具卡头部（`ToolHeader`）再次分叉。
 *
 * 两处的停止钮都是 `icon-xs`（`size-6`，24px）。抬头那一行只有 20px 高（`text-sm` 行高）时，
 * 按钮会在上下各溢出 2px，悬停底色比整行高出一圈，看起来就是「这颗按钮没有上下居中」
 * （用户报过）。所以右侧那一组必须和 `ToolHeader` 的 `head` 一样是 `h-6` + `items-center`。
 *
 * 静态渲染只检查布局约束，不把类名断言当成浏览器像素验证；无需 DOM 环境。
 */
import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { TooltipProvider } from '@fizz/ui/tooltip'
import { TurnStepGroup } from './TurnStepGroup'

const turnStepGroupSource = readFileSync(new URL('./TurnStepGroup.tsx', import.meta.url), 'utf8')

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
  it('停止钮所在的右侧操作组是 24px 高并垂直居中', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <TurnStepGroup
          label="执行命令"
          kind="tool"
          toolName="run_command"
          active
          live
          onStop={() => {}}
        >
          <div>step</div>
        </TurnStepGroup>
      </TooltipProvider>
    )
    const classLists = Array.from(html.matchAll(/class="([^"]*)"/g), (match) =>
      match[1]!.split(/\s+/)
    )
    // 右侧那一组：固定 24px 高、垂直居中（与 ToolHeader 的 head 同一条口径）
    const actions = classLists.find(
      (classes) =>
        classes.includes('h-6') && classes.includes('shrink-0') && classes.includes('gap-2')
    )
    expect(actions).toBeDefined()
    expect(actions).toContain('items-center')
    expect(actions).not.toContain('h-5')
    expect(actions).not.toContain('items-end')
    // 停止钮本身仍是 24px 热区，图标在按钮内居中（不能贴底 / 位移）
    const stop = html.match(/<button\b[^>]*class="[^"]*size-6[^"]*"[^>]*>([\s\S]*?)<\/button>/)
    expect(stop).not.toBeNull()
    const icon = stop![1]!.match(/<svg\b[^>]*>/)?.[0]
    expect(icon).toContain('size-3')
    expect(icon).toContain('text-destructive')
    expect(icon).not.toContain('self-end')
    expect(icon).not.toContain('translate-')
  })

  it('工具调用组内容区显示滚动条，同时保留箭头 pill 和原生滚动', () => {
    expect(turnStepGroupSource).toContain('overflow-y-auto')
    expect(turnStepGroupSource).not.toContain('no-scrollbar')
    expect(turnStepGroupSource).toContain(
      'className="max-h-64 overflow-y-auto ml-2 border-l border-border pr-10 pl-3"'
    )
    expect(turnStepGroupSource).toContain('pr-10 pl-3')
    expect(turnStepGroupSource).not.toContain('[scrollbar-gutter:stable]')
    expect(turnStepGroupSource).toContain('absolute right-3 top-1/2')
    expect(turnStepGroupSource).toContain("aria-label={tr('滚动到顶部')}")
    expect(turnStepGroupSource).toContain("aria-label={tr('滚动到底部')}")
    expect(turnStepGroupSource).toContain('scrollToTop')
    expect(turnStepGroupSource).toContain("scrollToBottom('smooth')")
  })
})
