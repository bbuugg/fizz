/**
 * 消息里的粘贴原文卡片：rehype 阶段把 ```pasted-text 围栏换成 `<paste-card>`。
 *
 * 防的回归：
 * - 我们自己写出去的围栏在聊天记录里露出一段带围栏的原文（没有卡片、也不能折叠）；
 * - 普通代码块被误折成粘贴卡片（用户自己写的 ```ts 必须原样渲染）；
 * - 原文在转换里被吞掉（卡片只剩标题，复制 / 选中拿不到内容）。
 * - 发出的消息退回大卡片：原文入口应像 @文件一样行内显示、悬停下划线，全文只在弹层里。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pasteCardsPlugin, pasteCardOf } from './paste-cards'
import { PASTE_BLOCK_INFO } from '@fizz/agent-kit/shared/lib/composer-doc'

const source = readFileSync(new URL('./paste-cards.tsx', import.meta.url), 'utf8')
const elementSource = source.slice(source.indexOf('export function PasteCardElement('))

/** hast 节点（与插件内部那份最小形状同构，测试里自己声明一份） */
type TestNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: TestNode[]
}

const text = (value: string): TestNode => ({ type: 'text', value })

const codeBlock = (language: string, body: string): TestNode => ({
  type: 'element',
  tagName: 'pre',
  children: [
    {
      type: 'element',
      tagName: 'code',
      properties: { className: [`language-${language}`] },
      children: [text(body)]
    }
  ]
})

const paragraph = (...children: TestNode[]): TestNode => ({
  type: 'element',
  tagName: 'p',
  children
})

describe('pasteCardOf', () => {
  it('认得出 pasted-text 围栏，原文整段进卡片', () => {
    const card = pasteCardOf(codeBlock(PASTE_BLOCK_INFO, '第一行\n第二行'))
    expect(card?.tagName).toBe('paste-card')
    expect(card?.properties).toMatchObject({ text: '第一行\n第二行' })
    // 子节点是可读文字：选中复制不会拿到空标签
    expect(card?.children).toEqual([text('第一行\n第二行')])
  })

  it('普通代码块不是粘贴卡片', () => {
    expect(pasteCardOf(codeBlock('ts', 'const a = 1'))).toBeNull()
    expect(pasteCardOf(paragraph(text('正文')))).toBeNull()
  })

  it('className 写成字符串形式也认（不同 hast 来源的形态）', () => {
    const node: TestNode = {
      type: 'element',
      tagName: 'pre',
      children: [
        {
          type: 'element',
          tagName: 'code',
          properties: { className: `language-${PASTE_BLOCK_INFO} other` },
          children: [text('x')]
        }
      ]
    }
    expect(pasteCardOf(node)?.properties).toMatchObject({ text: 'x' })
  })

  it('空围栏不换卡片（没有可折叠的内容）', () => {
    expect(pasteCardOf(codeBlock(PASTE_BLOCK_INFO, ''))).toBeNull()
  })
})

describe('pasteCardsPlugin', () => {
  it('就地替换文档里的粘贴围栏，并把孙节点也走一遍', () => {
    const tree: TestNode = {
      type: 'root',
      children: [
        paragraph(text('看这段：')),
        codeBlock(PASTE_BLOCK_INFO, 'a\nb'),
        { type: 'element', tagName: 'blockquote', children: [codeBlock(PASTE_BLOCK_INFO, 'c')] }
      ]
    }
    pasteCardsPlugin()(tree)
    expect(tree.children?.[1]?.tagName).toBe('paste-card')
    expect(tree.children?.[2]?.children?.[0]?.tagName).toBe('paste-card')
  })

  it('普通代码块原样保留', () => {
    const tree: TestNode = { type: 'root', children: [codeBlock('ts', 'x')] }
    pasteCardsPlugin()(tree)
    expect(tree.children?.[0]?.tagName).toBe('pre')
  })
})

describe('PasteCardElement 弹层', () => {
  it('原文入口是无边框无底色的行内文本，悬停下划线且可键盘聚焦', () => {
    const trigger = elementSource.slice(elementSource.indexOf('<span data-paste-card'), elementSource.indexOf('<PopoverContent'))
    expect(trigger).toContain('className="inline text-sm"')
    expect(trigger).toContain('<PopoverTrigger asChild>')
    expect(trigger).toContain('type="button"')
    expect(trigger).toContain("title={t('预览原文')}")
    expect(trigger).toContain('hover:underline')
    expect(trigger).toContain('focus-visible:underline')
    expect(trigger).toContain('whitespace-normal break-all')
    expect(trigger).not.toMatch(/\b(?:border|bg-card|rounded-lg|truncate|inline-block)\b/)
    expect(trigger).not.toContain('ChevronDown')
    expect(trigger).not.toContain("t('展开全文')")
    expect(trigger).toContain('{preview}')
    expect(trigger).toContain('{statsLabel}')
    expect(trigger).toContain('FileText')
    // 原文不能挤在消息气泡里展开，也不能因改入口样式而丢掉。
    expect(trigger).not.toContain('{text}')
    expect(elementSource.slice(elementSource.indexOf('<PopoverContent'))).toContain('{text}')
  })

  it('点开是带边框流光的玻璃弹层，并带图标 + 标题 + 统计的 header', () => {
    // 玻璃外壳与边缘流光由通用 PopoverContent 统一提供，调用方不再自己再挂一层
    expect(elementSource).toContain('<PopoverContent')
    expect(elementSource).not.toContain('useGlassPanel')
    expect(elementSource).not.toContain('glassEdge')
    expect(elementSource).toMatch(/text-sm font-medium[^>]*>\{t\('粘贴的原文'\)\}/)
    // 不再内联展开整段原文：正文只在 PopoverContent 里
    expect(elementSource).not.toContain('open &&')
  })
})
