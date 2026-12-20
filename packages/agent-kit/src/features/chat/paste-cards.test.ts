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

describe('PasteCardElement 打开方式', () => {
  const filePanelBranch = elementSource.slice(0, elementSource.indexOf('<Popover open='))
  const fallbackBranch = elementSource.slice(elementSource.indexOf('<Popover open='))

  it('有文件面板时点击作为临时文件打开，入口保持无边框无底色的行内文本', () => {
    expect(filePanelBranch).toContain('useWorkspaceFileOpener')
    expect(filePanelBranch).toContain("title={t('在文件面板中打开原文')}")
    expect(filePanelBranch).toContain('fileOpener.openDraft?.({')
    expect(filePanelBranch).toContain("name: `${t('粘贴的原文')}.txt`")
    expect(filePanelBranch).toContain('content: text')
    expect(filePanelBranch).toContain('type="button"')
    expect(filePanelBranch).toContain('hover:underline')
    expect(filePanelBranch).toContain('focus-visible:underline')
    expect(filePanelBranch).toContain('whitespace-normal break-all')
    expect(filePanelBranch).not.toMatch(/\b(?:border|bg-card|rounded-lg|truncate|inline-block)\b/)
    expect(filePanelBranch).toContain('{preview}')
    expect(filePanelBranch).toContain('{statsLabel}')
    expect(filePanelBranch).toContain('FileText')
    expect(filePanelBranch).not.toContain('{text}')
    expect(filePanelBranch).not.toContain('<Popover')
  })

  it('没有文件面板时退回玻璃弹层预览，原文只在弹层里展开', () => {
    expect(fallbackBranch).toContain('<Popover open={open} onOpenChange={setOpen}>')
    expect(fallbackBranch).toContain('<PopoverContent')
    expect(fallbackBranch).not.toContain('useGlassPanel')
    expect(fallbackBranch).not.toContain('glassEdge')
    expect(fallbackBranch).toMatch(/text-sm font-medium[^>]*>\{t\('粘贴的原文'\)\}/)
    expect(fallbackBranch).toContain('{text}')
    expect(elementSource).not.toContain('open &&')
  })
})
