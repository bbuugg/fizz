/**
 * `@` 点名 → 消息里可点 chip 的 rehype 变换单测。
 *
 * 防的回归：正文里的 `@相对路径` 渲染不成 chip（或者反过来，把**代码块里的** `@foo` 也
 * 变成了 chip、把已有链接拆坏）。这条变换是与 t3code 消息列表对齐的契约，改坏了只有
 * 肉眼看消息才发现。
 */
import { describe, expect, it } from 'vitest'
import { mentionChipOfLink, mentionChipsOf, mentionChipsPlugin } from './streamdown-mentions'

interface Node {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

const p = (...children: Node[]): Node => ({ type: 'element', tagName: 'p', children })

/** 把一棵树里的文字重新拼起来（chip 用它的原文），用于验证「渲染不丢字」 */
function textOf(node: Node): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

describe('mentionChipsPlugin', () => {
  it('段落里的 @路径 变成 mention-chip，前后文字原样保留', () => {
    const tree = p({ type: 'text', value: '看一下 @src/a.ts 这个文件' })
    mentionChipsPlugin()(tree)
    expect(tree.children).toEqual([
      { type: 'text', value: '看一下 ' },
      {
        type: 'element',
        tagName: 'mention-chip',
        properties: { path: 'src/a.ts', source: '@src/a.ts' },
        children: [{ type: 'text', value: '@src/a.ts' }]
      },
      { type: 'text', value: ' 这个文件' }
    ])
  })

  it('代码块与已有链接里的 @ 不认', () => {
    const code = { type: 'text', value: '@src/a.ts 是被引用的' } as Node
    const tree = p(
      { type: 'element', tagName: 'code', children: [code] },
      { type: 'element', tagName: 'a', children: [{ type: 'text', value: '@src/b.ts' }] }
    )
    mentionChipsPlugin()(tree)
    // 只有顶层的文字会被切；两个子树原封不动
    expect(tree.children?.[0]?.children?.[0]).toEqual(code)
    expect(tree.children?.[1]?.children?.[0]).toEqual({ type: 'text', value: '@src/b.ts' })
  })

  it('嵌套元素内部的文字照样切（粗体 / 斜体里点名也能点）', () => {
    const tree = p({
      type: 'element',
      tagName: 'strong',
      children: [{ type: 'text', value: '看 @a.ts 这里' }]
    })
    mentionChipsPlugin()(tree)
    expect(tree.children?.[0]?.children?.[1]?.tagName).toBe('mention-chip')
  })

  it('没有点名时一个节点都不多拆', () => {
    const tree = p({ type: 'text', value: '普通正文，没有点名' })
    mentionChipsPlugin()(tree)
    expect(tree.children).toEqual([{ type: 'text', value: '普通正文，没有点名' }])
  })

  it('切完拼回去必须还是原文（渲染不许丢字）', () => {
    const text = '先看 @src/api/Tag.php 再看 @docs/My File.md 收尾'
    const tree = p({ type: 'text', value: text })
    mentionChipsPlugin()(tree)
    expect(textOf(tree)).toBe(text)
  })
})

describe('链接形态的点名（输入框写出去的主路）', () => {
  const link = (href: string, label: string): Node => ({
    type: 'element',
    tagName: 'a',
    properties: { href },
    children: [{ type: 'text', value: label }]
  })

  it('label 等于文件名、./ 开头的链接变成 chip', () => {
    const tree = p(link('./src/api/Tag.php', 'Tag.php'))
    mentionChipsPlugin()(tree)
    expect(tree.children?.[0]).toEqual({
      type: 'element',
      tagName: 'mention-chip',
      properties: { path: 'src/api/Tag.php', source: '@src/api/Tag.php', kind: 'file' },
      children: [{ type: 'text', value: '@src/api/Tag.php' }]
    })
  })

  /** 目录在链接 URL 末尾带一个 `/`（见 `composer-doc.ts` 的 `mentionLinkOf`），解析时还原 */
  it('目录链接（尾斜杠）标成 kind=dir', () => {
    expect(mentionChipOfLink(link('./src/api/', 'api'))?.properties).toEqual({
      path: 'src/api',
      source: '@src/api',
      kind: 'dir'
    })
  })

  it('渲染管线把 ./x 归一成 /x、空格编码成 %20 之后照样认', () => {
    expect(mentionChipOfLink(link('/src/a.ts', 'a.ts'))?.properties).toEqual({
      path: 'src/a.ts',
      source: '@src/a.ts',
      kind: 'file'
    })
    expect(mentionChipOfLink(link('/docs/My%20File.md', 'My File.md'))?.properties).toEqual({
      path: 'docs/My File.md',
      source: '@docs/My File.md',
      kind: 'file'
    })
  })

  it('label 与文件名不一致、裸相对、外链都保持原样链接', () => {
    expect(mentionChipOfLink(link('./src/a.ts', '别的名字'))).toBeNull()
    expect(mentionChipOfLink(link('src/a.ts', 'a.ts'))).toBeNull()
    expect(mentionChipOfLink(link('https://x.com/a.ts', 'a.ts'))).toBeNull()
  })

  it('链接文字里混了别的元素时不动它', () => {
    const node: Node = {
      type: 'element',
      tagName: 'a',
      properties: { href: './a.ts' },
      children: [{ type: 'element', tagName: 'strong', children: [{ type: 'text', value: 'a.ts' }] }]
    }
    expect(mentionChipOfLink(node)).toBeNull()
  })

  it('插件里普通链接连子树一起跳过（不进去切文字）', () => {
    const tree = p(link('https://x.com/@a.ts', '@a.ts'))
    mentionChipsPlugin()(tree)
    expect(tree.children?.[0]?.tagName).toBe('a')
  })
})

describe('mentionChipsOf', () => {
  it('多段点名按顺序切开，位置不重叠', () => {
    const nodes = mentionChipsOf('@a.ts 与 @b.ts')
    expect(nodes.map((node) => node.tagName ?? node.value)).toEqual([
      'mention-chip',
      ' 与 ',
      'mention-chip'
    ])
  })
})
