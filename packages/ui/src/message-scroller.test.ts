// 防止消息视口强制原生细滚动条，覆盖宿主主题的圆角滑块和触屏隐藏规则。
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MessageScroller, MessageScrollerProvider, MessageScrollerViewport } from './message-scroller'
import scroller from './message-scroller.tsx?raw'

it('消息视口让宿主按设备决定滚动条样式和槽位', () => {
  const html = renderToStaticMarkup(h(MessageScrollerProvider, { autoScroll: false },
    h(MessageScroller, null, h(MessageScrollerViewport))))
  const viewport = html.match(/<[^>]*data-slot="message-scroller-viewport"[^>]*>/)?.[0]
  expect(viewport).toBeDefined()
  expect(viewport).not.toMatch(/scrollbar-thin|scrollbar-gutter-stable/)
})

/**
 * 防回归：「回到底部」圆钮走液态玻璃材质（与顶栏返回键一致），
 * 不能再退回实底/灰底按钮（`bg-background`、`hover:bg-muted` 会盖住玻璃层）。
 * 与 `apps/mobile/src/ui/message-scroller.test.ts` 对齐；用 `?raw` 读源码（本包不碰 Node 全局）。
 */
describe('消息列表滚动钮', () => {
  it('使用液态玻璃按钮且不带实色底 / 灰色 hover', () => {
    expect(scroller).toContain('import { LiquidGlassButton } from "./liquid-glass"')
    expect(scroller).toContain('<LiquidGlassButton')
    expect(scroller).toContain('tone="contrast"')
    expect(scroller).toContain('size-9 shrink-0 [&_svg]:size-[18px]')
    expect(scroller).not.toContain('size-10 shrink-0 [&_svg]:size-5')
    expect(scroller).not.toContain('border-border bg-background')
    expect(scroller).not.toContain('hover:bg-muted hover:text-foreground')
  })
})
