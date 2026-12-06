/**
 * 输入框文档 ⇄ 正文文本的往返契约。
 *
 * 防的回归：
 * - 往返不还原原文（草稿 / 队列 / 编辑重发回填后，用户看到的正文被改写）；
 * - 手打的 `[x](y)` / 外链 / `@abc` 被当成点名（用户报过「@ 后面跟任何内容都成文件」）；
 * - 引用的出处 / 批注在往返里丢掉（输入框里的 chip 点不动、批注回填不出来）；
 * - 引用被写成块级形态（一条占一行，与「像普通文字一样排在句子里」的要求相反）。
 */
import { describe, expect, it } from 'vitest'
import {
  mentionLinkOf,
  mentionPathOfLink,
  parseComposerDoc,
  plainTextOfComposer,
  quoteBlockOf,
  serializeComposerDoc,
  type ComposerDoc
} from './composer-doc'

const roundTrip = (text: string): string => serializeComposerDoc(parseComposerDoc(text))

describe('serializeComposerDoc / parseComposerDoc 往返', () => {
  const cases = [
    '',
    '你好',
    'a\n',
    'a\n\nb',
    // `>x` / `> x` 是用户手打的正文，不许悄悄变成引用节点
    '>x',
    '[Tag.php](./src/api/Tag.php)',
    '[My File.md](<./docs/My File.md>)',
    '看 [a.ts](./a.ts) 与 [b.ts](./src/b.ts)',
    // 裸相对 / 外链 / 手打链接都只是普通文字
    '[a.ts](src/a.ts)',
    '[a](https://x.com/a)',
    '@src/a.ts'
  ]
  for (const text of cases) {
    it(`原样还原：${JSON.stringify(text)}`, () => {
      expect(roundTrip(text)).toBe(text)
    })
  }

  it('空文本落成一个空段落（Tiptap 的 doc 至少要有一块）', () => {
    expect(parseComposerDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('选过的点名是 mention 节点，手打的 @路径 只是文字', () => {
    const doc = parseComposerDoc('看 [Tag.php](./src/api/Tag.php)')
    expect(doc.content[0]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: '看 ' },
        { type: 'mention', attrs: { path: 'src/api/Tag.php' } }
      ]
    })
    const legacy = parseComposerDoc('看 @src/api/Tag.php')
    expect(legacy.content[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text: '看 @src/api/Tag.php' }]
    })
  })
})

describe('引用节点（行内）', () => {
  const mark = {
    messageId: 'msg 1',
    text: '原文',
    start: 3,
    end: 9,
    prefix: '前文',
    suffix: '后文',
    source: 'Tag.php',
    comment: '这段没看懂'
  }

  it('写了多长就往返多长：原文 / 出处 / 批注全在链接里', () => {
    const doc: ComposerDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '看下 ' },
            quoteBlockOf('原文', mark),
            { type: 'text', text: ' 这句' }
          ]
        }
      ]
    }
    const text = serializeComposerDoc(doc)
    // 行内链接：引用夹在句子里，不是一条占一行的块
    expect(text.startsWith('看下 [原文](./fizz-quote?')).toBe(true)
    expect(text.endsWith(' 这句')).toBe(true)
    expect(parseComposerDoc(text).content[0]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: '看下 ' },
        quoteBlockOf('原文', mark),
        { type: 'text', text: ' 这句' }
      ]
    })
    expect(roundTrip(text)).toBe(text)
  })

  it('一行可以有多个引用（行内节点的意义）', () => {
    const text = serializeComposerDoc({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [quoteBlockOf('甲'), { type: 'text', text: ' 和 ' }, quoteBlockOf('乙')]
        }
      ]
    })
    expect(parseComposerDoc(text).content[0]).toEqual({
      type: 'paragraph',
      content: [quoteBlockOf('甲'), { type: 'text', text: ' 和 ' }, quoteBlockOf('乙')]
    })
  })

  it('原文里有 `[` `]` `\\` 也能往返（写出去时转义）', () => {
    const original = 'arr[0] = a\\b'
    const doc: ComposerDoc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [quoteBlockOf(original)] }]
    }
    const text = serializeComposerDoc(doc)
    expect(text).toBe('[arr\\[0\\] = a\\\\b](./fizz-quote?s=0&e=0&p=&q=)')
    expect(parseComposerDoc(text).content[0]).toEqual(doc.content[0])
  })

  it('旧版块引用（`> 原文` + 指针行）仍然认得，出处不丢', () => {
    const text = `> 第一行\n> 第二行\n> fizz-quote://v1/msg%201?s=3&e=9&p=%E5%89%8D%E6%96%87&q=%E5%90%8E%E6%96%87&src=Tag.php`
    const doc = parseComposerDoc(text)
    expect(doc.content[0]).toEqual({
      type: 'paragraph',
      content: [
        {
          type: 'quote',
          attrs: {
            text: '第一行\n第二行',
            messageId: 'msg 1',
            start: 3,
            end: 9,
            prefix: '前文',
            suffix: '后文',
            source: 'Tag.php',
            comment: ''
          }
        }
      ]
    })
    // 再写出去就是新形态（行内链接），内容还在
    const out = serializeComposerDoc(doc)
    expect(out).toContain('[第一行 第二行](./fizz-quote?')
  })
})

describe('mentionLinkOf', () => {
  it('普通路径写成 ./ 开头的链接', () => {
    expect(mentionLinkOf('src/api/Tag.php')).toBe('[Tag.php](./src/api/Tag.php)')
  })

  it('带空白 / 括号的路径用 <...> 包住 URL', () => {
    expect(mentionLinkOf('docs/My File.md')).toBe('[My File.md](<./docs/My File.md>)')
    expect(mentionLinkOf('a/f (1).md')).toBe('[f (1).md](<./a/f (1).md>)')
  })

  it('前导 ./ 或 / 与反斜杠都归一化掉', () => {
    expect(mentionLinkOf('./src/a.ts')).toBe('[a.ts](./src/a.ts)')
    expect(mentionLinkOf('/src/a.ts')).toBe('[a.ts](./src/a.ts)')
    expect(mentionLinkOf('src\\a.ts')).toBe('[a.ts](./src/a.ts)')
  })
})

describe('mentionPathOfLink', () => {
  it('认 ./ 与 / 开头的链接（渲染后 harden 会把 ./x 归一成 /x）', () => {
    expect(mentionPathOfLink('Tag.php', './src/api/Tag.php')).toBe('src/api/Tag.php')
    expect(mentionPathOfLink('Tag.php', '/src/api/Tag.php')).toBe('src/api/Tag.php')
    expect(mentionPathOfLink('My File.md', '<./docs/My File.md>')).toBe('docs/My File.md')
    // 渲染管线里空格会变成 %20
    expect(mentionPathOfLink('My File.md', '/docs/My%20File.md')).toBe('docs/My File.md')
  })

  it('label 与文件名不一致、外链、裸相对、锚点都不算点名', () => {
    expect(mentionPathOfLink('其它.md', './src/a.ts')).toBeNull()
    expect(mentionPathOfLink('a', 'https://x.com/a')).toBeNull()
    expect(mentionPathOfLink('a.ts', 'src/a.ts')).toBeNull()
    expect(mentionPathOfLink('a', '#anchor')).toBeNull()
    expect(mentionPathOfLink('a.ts', '../a.ts')).toBeNull()
  })
})

describe('plainTextOfComposer', () => {
  it('点名链接还原成 @路径（消息目录 / 编辑提示条 / 复制用）', () => {
    expect(plainTextOfComposer('看 [Tag.php](./src/api/Tag.php) 这个')).toBe(
      '看 @src/api/Tag.php 这个'
    )
  })

  it('引用链接还原成 `> 原文`，不带 percent-encoded 参数', () => {
    const text = serializeComposerDoc({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [quoteBlockOf('原文'), { type: 'text', text: ' 这是啥？' }] }
      ]
    })
    expect(plainTextOfComposer(text)).toBe('> 原文 这是啥？')
  })

  it('普通链接与正文原样不动', () => {
    const text = '[文档](https://x.com/a)\n\n看这里'
    expect(plainTextOfComposer(text)).toBe(text)
  })
})
