/**
 * 引用指针协议（行内链接 `./fizz-quote?…` 与旧版 `fizz-quote://v1/…` 指针行）的往返与拒识。
 *
 * 防的回归：
 * - 引用的出处（消息 id / 偏移 / 上下文 / 来源标签 / 批注）写进正文再解析回来后丢失，
 *   表现是「输入框里的引用点不动了 / 批注没了」；
 * - 手打的正文（以 `fizz-quote:` 开头的一段话）被当成引用指针；
 * - 中文上下文 / 带空格的消息 id 在 URL 编码里被拼坏；
 * - 发给模型的正文里留着一串 percent-encoded 参数。
 */
import { describe, expect, it } from 'vitest'
import { quoteLinkOf, quoteMarkOfLink, quotesToPlainText, type QuoteMark } from './quote-pointer'

const mark: QuoteMark = {
  messageId: 'msg-1',
  text: '原文',
  start: 12,
  end: 34,
  prefix: '前文 context',
  suffix: '后文 context',
  source: 'Tag.php',
  comment: ''
}

describe('quoteLinkOf / quoteMarkOfLink 往返', () => {
  it('原文进 label、出处与批注进参数，解析回来一字不差', () => {
    const withComment: QuoteMark = { ...mark, comment: '这段没看懂' }
    const link = quoteLinkOf(withComment)
    expect(link.startsWith('[原文](./fizz-quote?')).toBe(true)
    expect(quoteMarkOfLink('原文', link.slice(link.indexOf('](') + 2, -1))).toEqual(withComment)
  })

  it('harden 归一化之后的绝对路径也认（/fizz-quote?…）', () => {
    const link = quoteLinkOf(mark)
    const href = link.slice(link.indexOf('](') + 2, -1)
    expect(quoteMarkOfLink('原文', href.replace('./fizz-quote', '/fizz-quote'))).toEqual(mark)
  })

  it('多行原文压成一行（链接 label 不能带换行）', () => {
    const link = quoteLinkOf({ ...mark, text: '第一行\n\n第二行' })
    expect(link.startsWith('[第一行 第二行](')).toBe(true)
    expect(quoteMarkOfLink('第一行 第二行', link.slice(link.indexOf('](') + 2, -1))?.text).toBe(
      '第一行 第二行'
    )
  })

  it('手打的链接 / 缺参数的地址都不算引用', () => {
    expect(quoteMarkOfLink('原文', './fizz-quote?s=1')).toBeNull()
    expect(quoteMarkOfLink('原文', './fizz-quote?s=5&e=2')).toBeNull()
    expect(quoteMarkOfLink('原文', 'https://x.com/a')).toBeNull()
    expect(quoteMarkOfLink('', './fizz-quote?s=1&e=2')).toBeNull()
  })
})

describe('quotesToPlainText', () => {
  it('行内引用还原成 `> 原文`，批注补一行', () => {
    const link = quoteLinkOf({ ...mark, comment: '这段没看懂' })
    expect(quotesToPlainText(`看下 ${link} 这句`)).toBe('看下 > 原文\n批注：这段没看懂 这句')
  })
})
