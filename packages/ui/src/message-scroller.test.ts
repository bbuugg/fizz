// 防止消息视口强制原生细滚动条，覆盖宿主主题的圆角滑块和触屏隐藏规则。
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { MessageScroller, MessageScrollerProvider, MessageScrollerViewport } from './message-scroller'

it('消息视口让宿主按设备决定滚动条样式和槽位', () => {
  const html = renderToStaticMarkup(h(MessageScrollerProvider, { autoScroll: false },
    h(MessageScroller, null, h(MessageScrollerViewport))))
  const viewport = html.match(/<[^>]*data-slot="message-scroller-viewport"[^>]*>/)?.[0]
  expect(viewport).toBeDefined()
  expect(viewport).not.toMatch(/scrollbar-thin|scrollbar-gutter-stable/)
})
