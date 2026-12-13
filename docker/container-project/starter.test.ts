/** 防回归：两套容器模板只提供静态欢迎页，不再夹带教程、示例交互或装饰动效。 */
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ViteApp from './starter/src/App'

function source(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8')
}

describe('容器模板 · 极简欢迎页', () => {
  it('Vite 完整页面只有一个主标题和一句提示，无导航、教程列表和示例按钮', () => {
    const html = renderToStaticMarkup(createElement(ViteApp))
    expect(html.match(/<main\b/g)).toHaveLength(1)
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html.match(/<p\b/g)).toHaveLength(1)
    expect(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())
      .toBe('欢迎 项目已就绪，开始构建你的应用。')
    expect(html).not.toMatch(/<(?:header|nav|button|a|ul|ol|dl|svg|canvas|video)\b/)
    expect(html).not.toMatch(/(?:animate-|transition|blur|shadow|gradient|bg-brand)/)
  })

  it('Next.js 首页与 Vite 使用相同的静态欢迎内容', () => {
    // Next.js 由框架编译 preserve JSX，Node 测试不借用它的构建链；直接确认两份组件一致。
    expect(source('./starter-nextjs/src/app/page.tsx'))
      .toBe(source('./starter/src/pages/Home.tsx'))
  })
})

describe('欢迎页样式与外壳', () => {
  it.each([
    './starter/src/index.css',
    './starter-nextjs/src/app/globals.css',
  ])('%s 仅保留中性色和基本排版，不添加动效或自定义滚动条', (path) => {
    const css = source(path)
    expect(css).toContain('color-scheme: light')
    expect(css).toContain('--color-muted-foreground: #525252')
    expect(css).not.toMatch(/brand|@keyframes|animation|transition|gradient|blur|scrollbar/)
  })

  it('Next.js 外壳保留中文文档语义，不引入示例导航和客户端交互', () => {
    const layout = source('./starter-nextjs/src/app/layout.tsx')
    const page = source('./starter-nextjs/src/app/page.tsx')
    expect(layout).toContain('<html lang="zh-CN">')
    expect(layout).toContain('<body>{children}</body>')
    expect(layout + page).not.toMatch(/use client|SiteNav|Counter|next\/navigation/)
  })
})
