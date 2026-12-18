// 防止工具输出强制原生滚动条，覆盖宿主的圆角滑块和触屏隐藏规则。
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CodeBlockContent } from './code-block'

it('工具输出保留滚动能力，滚动条样式交给宿主', () => {
  const html = renderToStaticMarkup(h(CodeBlockContent, { wrap: true }, 'output'))
  expect(html).toContain('overflow-auto')
  expect(html).not.toMatch(/scrollbar-thin|scrollbar-width:thin/)
})
