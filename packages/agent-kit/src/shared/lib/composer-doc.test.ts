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
  mentionChipOf,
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
  // 普通围栏内的文字是不透明源码；闭合后仍要恢复正常的引用 / 点名解析。
  it.each([
    ['```md', '~~~', '```'],
    ['````md', '```', '`````'],
    ['~~~md', '```', '~~~~'],
    ['  ```md', '~~~', '  ```'],
  ])('围栏 %s 内不解析节点，闭合后正常解析', (open, inner, close) => {
    const text = `${open}\n> A\n> B\n[a.ts](./a.ts)\n${inner}\n${close}\n[b.ts](./b.ts)`
    const doc = parseComposerDoc(text)
    expect(serializeComposerDoc(doc)).toBe(text)
    expect(doc.content.at(-1)?.content?.[0]?.type).toBe('inlineChip')
    expect(doc.content.slice(0, -1).flatMap((block) => block.content ?? []).every((node) => node.type === 'text')).toBe(true)
  })

  it('未闭合围栏内的引用仍按原文保留', () => {
    const text = '```md\n> A\n> B\n[a.ts](./a.ts)'
    expect(roundTrip(text)).toBe(text)
  })

  it('围栏关闭后仍识别真正的粘贴块，旧引用按普通正文保留', () => {
    const text = '```md\n> 源码\n```\n\n```pasted-text\n原文\n```\n> 旧引用'
    const doc = parseComposerDoc(text)
    expect(doc.content[1]?.content).toEqual([{ type: 'text', text: '> 源码' }])
    expect(doc.content[4]?.content?.[0]?.type).toBe('paste')
    expect(doc.content[5]?.content).toEqual([{ type: 'text', text: '> 旧引用' }])
  })

  const cases = [
    '',
    '你好',
    'a\n',
    'a\n\nb',
    // `>x` / `> x` 是用户手打的正文，不许悄悄变成引用节点
    '>x',
    '[Tag.php](./src/api/Tag.php)',
    '[My File.md](<./docs/My File.md>)',
    // 目录点名：URL 末尾那个 `/` 是「这是文件夹」的记号，必须原样往返
    '[src](./src/)',
    '[my folder](<./docs/my folder/>)',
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

  it('选过的点名是 inlineChip 节点，手打的 @路径 只是文字', () => {
    const doc = parseComposerDoc('看 [Tag.php](./src/api/Tag.php)')
    expect(doc.content[0]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: '看 ' },
        { type: 'inlineChip', attrs: { kind: 'file', path: 'src/api/Tag.php' } }
      ]
    })
    const legacy = parseComposerDoc('看 @src/api/Tag.php')
    expect(legacy.content[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text: '看 @src/api/Tag.php' }]
    })
  })

  it('目录点名从尾斜杠还原出 kind（否则重开草稿就分不清文件夹）', () => {
    const doc = parseComposerDoc('看 [src](./src/) 和 [a.ts](./src/a.ts)')
    expect(doc.content[0]).toEqual({
      type: 'paragraph',
      content: [
        { type: 'text', text: '看 ' },
        { type: 'inlineChip', attrs: { kind: 'dir', path: 'src' } },
        { type: 'text', text: ' 和 ' },
        { type: 'inlineChip', attrs: { kind: 'file', path: 'src/a.ts' } }
      ]
    })
  })

  it('历史 JSON 里的旧 mention / quote 节点仍能序列化成相同正文链接', () => {
    const unified = serializeComposerDoc({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          mentionChipOf({ path: 'src/a.ts', kind: 'file' }),
          mentionChipOf({ kind: 'dir', path: 'src' }),
          mentionChipOf({ kind: 'skill', id: 'review', label: 'review' }),
          quoteBlockOf('原文', null)
        ]
      }]
    })
    const legacy = serializeComposerDoc({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { path: 'src/a.ts' } },
          { type: 'mention', attrs: { kind: 'dir', path: 'src' } },
          { type: 'mention', attrs: { kind: 'skill', id: 'review', label: 'review' } },
          { type: 'quote', attrs: { text: '原文', messageId: null, start: null, end: null, prefix: '', suffix: '', source: '', comment: '' } }
        ]
      }]
    })
    expect(unified).toBe(legacy)
    expect(roundTrip(legacy)).toBe(legacy)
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

  it('目录在 URL 末尾带 /：正文里那一段文本是唯一能带上「文件夹」的载体', () => {
    expect(mentionLinkOf('src', 'dir')).toBe('[src](./src/)')
    expect(mentionLinkOf('docs/my folder', 'dir')).toBe('[my folder](<./docs/my folder/>)')
    // 文件不会多出尾斜杠
    expect(mentionLinkOf('src', 'file')).toBe('[src](./src)')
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

  it('目录链接去掉尾斜杠后仍然认路径（kind 由调用方另判）', () => {
    expect(mentionPathOfLink('src', './src/')).toBe('src')
    expect(mentionPathOfLink('my folder', '<./docs/my folder/>')).toBe('docs/my folder')
  })

  it('label 与文件名不一致、外链、裸相对、锚点都不算点名', () => {
    expect(mentionPathOfLink('其它.md', './src/a.ts')).toBeNull()
    expect(mentionPathOfLink('a', 'https://x.com/a')).toBeNull()
    expect(mentionPathOfLink('a.ts', 'src/a.ts')).toBeNull()
    expect(mentionPathOfLink('a', '#anchor')).toBeNull()
    expect(mentionPathOfLink('a.ts', '../a.ts')).toBeNull()
  })
})

describe('粘贴块（行内 atom）', () => {
  // 防回归：草稿反复恢复不吞卡片前空行；复制只转换块外协议，原文里的链接 / 指针不动。
  it.each(['\n', '\n\n', 'prompt\n\n', 'prompt\n\n\n'])('反复恢复保留粘贴块前空段落：%j', (prefix) => {
    const original = `${prefix}\`\`\`pasted-text\na\nb\n\`\`\`\n`
    let restored = original
    for (let index = 0; index < 3; index += 1) {
      restored = roundTrip(restored)
      expect(restored).toBe(original)
    }
  })

  it('只转换粘贴块外的链接，指针按普通正文保留，块内原文（含空行和内层围栏）完整保留', () => {
    const pointer = '> fizz-quote://v1/id?s=0&e=1&p=&q='
    const original = `[a.ts](./src/a.ts)\n${pointer}\n\n\`\`\`ts\nconst x = 1\n\`\`\`\n`
    const pasted = serializeComposerDoc({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'paste', attrs: { text: original } }] }
    ] })
    const text = `[b.ts](./src/b.ts)\n${pointer}\n${pasted}\n[c.ts](./src/c.ts)`
    expect(plainTextOfComposer(text)).toBe(`@src/b.ts\n${pointer}\n${original}\n@src/c.ts`)
  })

  it('相邻粘贴块的原文不被当成点名或引用处理', () => {
    const text = '```pasted-text\n[a.ts](./src/a.ts)\n```\n```pasted-text\n> fizz-quote://v1/id?s=0&e=1&p=&q=\n```'
    expect(plainTextOfComposer(text)).toBe('[a.ts](./src/a.ts)\n> fizz-quote://v1/id?s=0&e=1&p=&q=')
  })

  it('块外旧引用指针按普通正文保留，真实空行也不丢', () => {
    const first = '```pasted-text\na\n```'
    const second = '```pasted-text\nb\n```'
    expect(plainTextOfComposer(`${first}\n> fizz-quote://v1/id?s=0&e=1&p=&q=\n${second}`)).toBe(
      'a\n> fizz-quote://v1/id?s=0&e=1&p=&q=\nb'
    )
    expect(plainTextOfComposer(`${first}\n\n${second}`)).toBe('a\n\nb')
  })

  /** 行内 chip：段落里只放一枚粘贴块 */
  const pasteDoc = (text: string): ComposerDoc => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'paste', attrs: { text } }] }]
  })

  it('写成 ```pasted-text 围栏，往返还原成同一个行内 chip', () => {
    const doc = pasteDoc('第一行\n\n第三行')
    const text = serializeComposerDoc(doc)
    expect(text).toBe('```pasted-text\n第一行\n\n第三行\n```')
    expect(parseComposerDoc(text)).toEqual(doc)
    expect(roundTrip(text)).toBe(text)
  })

  it('原文里有 ``` 时围栏自动加长（否则块会提前闭合）', () => {
    const doc = pasteDoc('```ts\nconst a = 1\n```')
    const text = serializeComposerDoc(doc)
    expect(text.startsWith('````pasted-text\n')).toBe(true)
    expect(text.endsWith('\n````')).toBe(true)
    expect(parseComposerDoc(text)).toEqual(doc)
  })

  it('段落里夹着粘贴块：序列化把它拆成围栏块，读回来并回前段末尾', () => {
    const doc: ComposerDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '看这段：' },
            { type: 'paste', attrs: { text: 'a\nb' } }
          ]
        },
        { type: 'paragraph', content: [{ type: 'text', text: '帮我改一下' }] }
      ]
    }
    const text = serializeComposerDoc(doc)
    // 行内 chip 从段落里拆出来，前后文字各成一行，围栏夹在中间
    expect(text).toBe('看这段：\n```pasted-text\na\nb\n```\n帮我改一下')
    // 读回来：围栏并回前段，卡片紧跟「看这段：」，后面的文字另起一段
    expect(parseComposerDoc(text)).toEqual(doc)
  })

  it('没有收尾围栏时按普通正文走，不吞掉后面的内容', () => {
    const text = '```pasted-text\n还没写完\n后面这句不能被吃掉'
    const doc = parseComposerDoc(text)
    expect(doc.content).toHaveLength(3)
    expect(doc.content.every((block) => block.type === 'paragraph')).toBe(true)
    expect(plainTextOfComposer(text)).toBe(text)
  })

  it('围栏里的内容不会被解析成点名 / 引用（原文原样）', () => {
    const original = '[a.ts](./src/a.ts)\n> 引用样式的一行'
    const doc = pasteDoc(original)
    expect(parseComposerDoc(serializeComposerDoc(doc))).toEqual(doc)
  })

  it('给人看的那一版剥掉围栏、只留原文（复制 / 编辑条）', () => {
    const text = serializeComposerDoc(pasteDoc('a.ts 这个文件\n> 不是引用'))
    expect(plainTextOfComposer(text)).toBe('a.ts 这个文件\n> 不是引用')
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
