/**
 * 输入框文档 ⇄ 正文文本的往返契约。
 *
 * 防的回归：
 * - 往返不还原原文（草稿 / 队列 / 编辑重发回填后，用户看到的正文被改写）；
 * - 手打的 `[x](y)` / 外链 / `@abc` 被当成点名（用户报过「@ 后面跟任何内容都成文件」）；
 * - 引用块在往返里被并成一段（模型与用户看到的段落结构变了）。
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
    '> x',
    '> x\n> y',
    '>',
    'a\n> x\n\nb',
    // `>x` 是用户手打的正文，不许悄悄变成引用块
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

  it('引用块里的每行是一个段落，空行也保留', () => {
    const doc = parseComposerDoc('> 第一行\n>\n> 第二行')
    expect(doc.content).toEqual([
      {
        type: 'blockquote',
        attrs: { messageId: null },
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '第一行' }] },
          { type: 'paragraph' },
          { type: 'paragraph', content: [{ type: 'text', text: '第二行' }] }
        ]
      }
    ])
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

describe('quoteBlockOf', () => {
  it('划选的一段原文写成逐行前缀的引用块', () => {
    const doc: ComposerDoc = {
      type: 'doc',
      content: [{ type: 'paragraph' }, quoteBlockOf('第一行\n\n第二行'), { type: 'paragraph' }]
    }
    expect(serializeComposerDoc(doc)).toBe('\n> 第一行\n>\n> 第二行\n')
  })
})

describe('plainTextOfComposer', () => {
  it('点名链接还原成 @路径（消息目录 / 编辑提示条 / 复制用）', () => {
    expect(plainTextOfComposer('看 [Tag.php](./src/api/Tag.php) 这个')).toBe(
      '看 @src/api/Tag.php 这个'
    )
  })

  it('普通链接与正文原样不动，引用前缀保留', () => {
    const text = '> 原文 [文档](https://x.com/a)\n\n看这里'
    expect(plainTextOfComposer(text)).toBe(text)
  })
})
