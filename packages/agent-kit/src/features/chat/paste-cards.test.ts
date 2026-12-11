/**
 * 消息里的粘贴原文卡片：rehype 阶段把 ```pasted-text 围栏换成 `<paste-card>`。
 *
 * 防的回归：
 * - 我们自己写出去的围栏在聊天记录里露出一段带围栏的原文（没有卡片、也不能折叠）；
 * - 普通代码块被误折成粘贴卡片（用户自己写的 ```ts 必须原样渲染）；
 * - 原文在转换里被吞掉（卡片只剩标题，复制 / 选中拿不到内容）。
 */
import { describe, expect, it } from 'vitest'
import { pasteCardsPlugin, pasteCardOf } from './paste-cards'
import { PASTE_BLOCK_INFO } from '@fizz/agent-kit/shared/lib/composer-doc'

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
