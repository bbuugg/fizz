/**
 * 消息里的引用 chip：rehype 阶段把「行内引用链接 / 旧版引用块」换成 `<quote-card>`。
 *
 * 防的回归：
 * - 我们自己写出去的引用没有被认出来（消息里露出一段 `fizz-quote?…` 的地址）；
 * - 普通链接 / 普通引用块（用户历史消息里的 `> 原文`、不是我们写的）被误认成引用；
 * - 引用原文或批注被吞掉（chip 只剩来源标签 / 空标签）。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { quoteCardsPlugin, quoteCardOf } from './quote-cards'
import { quoteLinkOf, quoteMarkTextOf } from '@fizz/contracts/quote-pointer'

/** hast 节点（与插件内部那份最小形状同构，测试里自己声明一份） */
type TestNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: TestNode[]
}

const text = (value: string): TestNode => ({ type: 'text', value })
const paragraph = (...children: TestNode[]): TestNode => ({
  type: 'element',
  tagName: 'p',
  children
})
const blockquote = (...children: TestNode[]): TestNode => ({
  type: 'element',
  tagName: 'blockquote',
  children
})
const link = (label: string, href: string): TestNode => ({
  type: 'element',
  tagName: 'a',
  properties: { href },
  children: [text(label)]
})

const mark = {
  messageId: 'm1',
  text: '原文',
  start: 3,
  end: 9,
  prefix: '前',
  suffix: '后',
  source: 'Tag.php',
  comment: ''
}

const pointerLine = () =>
  quoteMarkTextOf({
    messageId: 'm1',
    start: 3,
    end: 9,
    prefix: '前',
    suffix: '后',
    source: 'Tag.php',
    comment: ''
  })

/** 链接里取出 href（客户端写出去的是相对地址，harden 之后会变成 / 开头） */
const hrefOf = (value: string): string => value.slice(value.indexOf('](') + 2, -1)
const quoteCardsSource = readFileSync(new URL('./quote-cards.tsx', import.meta.url), 'utf8')
const quoteCardView = quoteCardsSource.slice(quoteCardsSource.indexOf('export function QuoteCardElement('))

describe('quoteCardOf（行内链接）', () => {
  it('认得出我们写出去的引用链接，批注跟着进 chip', () => {
    const card = quoteCardOf(link('原文', hrefOf(quoteLinkOf({ ...mark, comment: '这段没看懂' }))))
    expect(card?.tagName).toBe('quote-card')
    expect(card?.properties).toMatchObject({
      text: '原文',
      comment: '这段没看懂',
      source: 'Tag.php',
      messageId: 'm1',
      start: 3,
      end: 9
    })
    // 子节点是可读文字：选中复制不会拿到空标签
    expect(card?.children?.[0]).toEqual({ type: 'text', value: '这段没看懂' })
  })

  it('harden 归一化后的绝对路径也认', () => {
    const href = hrefOf(quoteLinkOf(mark)).replace('./fizz-quote', '/fizz-quote')
    expect(quoteCardOf(link('原文', href))?.tagName).toBe('quote-card')
  })

  it('普通链接（含点名链接）原样保留', () => {
    expect(quoteCardOf(link('a.ts', './src/a.ts'))).toBeNull()
    expect(quoteCardOf(link('文档', 'https://x.com/a'))).toBeNull()
  })
})

describe('quoteCardOf（旧版引用块）', () => {
  it('认得出引用块 + 末尾指针（markdown 里连续 `>` 是同一段里的软换行）', () => {
    const card = quoteCardOf(blockquote(paragraph(text(`第一行\n第二行\n${pointerLine()}`))))
    expect(card?.tagName).toBe('quote-card')
    expect(card?.properties).toMatchObject({
      text: '第一行\n第二行',
      source: 'Tag.php',
      messageId: 'm1',
      start: 3,
      end: 9
    })
  })

  it('引用里带空行（多个段落）时也能认出来', () => {
    const card = quoteCardOf(
      blockquote(
        paragraph(text('第一行')),
        paragraph(text('')),
        paragraph(text(`第二行\n${pointerLine()}`))
      )
    )
    expect(card?.properties?.text).toBe('第一行\n\n第二行')
  })

  it('普通引用块原样保留（不当 chip）', () => {
    expect(quoteCardOf(blockquote(paragraph(text('用户自己写的引用'))))).toBeNull()
    expect(
      quoteCardOf(blockquote(paragraph(text('看这个')), paragraph(text('普通结尾'))))
    ).toBeNull()
  })

  it('只有指针、没有原文时也不当 chip（chip 没有可显示的内容）', () => {
    expect(quoteCardOf(blockquote(paragraph(text(pointerLine()))))).toBeNull()
  })
})

describe('quoteCardsPlugin', () => {
  it('就地换成自定义标签，其余子树不动', () => {
    const tree: TestNode = {
      type: 'root',
      children: [
        paragraph(text('看下 '), link('原文', hrefOf(quoteLinkOf(mark))), text(' 这句')),
        paragraph(text('后面的正文'))
      ]
    }
    quoteCardsPlugin()(tree)
    const [first, second] = tree.children ?? []
    expect(first?.children?.[1]?.tagName).toBe('quote-card')
    // 引用前后的文字原样留在同一段里（行内，不拆行）
    expect(first?.children?.[0]).toEqual({ type: 'text', value: '看下 ' })
    expect(first?.children?.[2]).toEqual({ type: 'text', value: ' 这句' })
    expect(second?.tagName).toBe('p')
  })
})

describe('消息中的引用排版', () => {
  it('复用输入框的宽度预算，并允许长引用在当前行内折行', () => {
    expect(quoteCardView).toContain("useQuotePreview(displayComment || displayText || t('（空引用）'))")
    expect(quoteCardView).toContain('mx-0.5 inline whitespace-normal break-all')
    for (const forbidden of ['inline-block', 'whitespace-nowrap', 'text-ellipsis', 'overflow-hidden']) {
      expect(quoteCardView).not.toContain(forbidden)
    }
  })

  it('有批注时显示批注而不是把批注追加在原文后，完整原文仍可访问', () => {
    expect(quoteCardView).toContain('<span className="sr-only">{displayText || t(\'（空引用）\')}</span>')
    expect(quoteCardView).toContain('{preview.text}')
    expect(quoteCardView).not.toContain('{displayComment &&')
    expect(quoteCardView).toContain('title={title}')
    expect(quoteCardView).toContain('focus-visible:outline focus-visible:outline-2')
  })
})
