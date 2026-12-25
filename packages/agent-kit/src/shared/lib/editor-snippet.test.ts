/**
 * `snippetParagraphsOf` 的用例。
 *
 * 防的回归：输入框的文档模型只有段落，代码块是「围栏行 + 逐行段落」拼出来的 ——
 * 围栏长度选错（代码里自带 ```）会让块提前闭合；行号 / 语言写丢的话，
 * 用户对着聊天就找不回源码位置，模型也看不出这是什么语言。
 */
import { describe, expect, it } from 'vitest'
import { SNIPPET_MAX_CHARS, snippetParagraphsOf, type EditorSnippet } from './editor-snippet'
import { parseComposerDoc, serializeComposerDoc } from './composer-doc'

function textsOf(snippet: EditorSnippet): string[] {
  return snippetParagraphsOf(snippet).map((block) => {
    if (block.type !== 'paragraph') return ''
    return (block.content ?? [])
      .map((node) => (node.type === 'inlineChip' && node.attrs.kind !== 'quote'
        ? `@${node.attrs.path}`
        : node.type === 'text' ? node.text : ''))
      .join('')
  })
}

describe('snippetParagraphsOf', () => {
  // 防回归：恢复草稿 / 队列编辑时，代码里的引用、文件链接及 pasted-text 都不能变成 chip。
  it('任意源码经过草稿恢复与再次编辑后原样保留', () => {
    const doc = { type: 'doc' as const, content: snippetParagraphsOf({
      path: 'example.md', language: 'markdown',
      text: '> A\n> B\n\n[a.ts](./a.ts)\n```pasted-text\n原文\n```\n'
    }) }
    const text = serializeComposerDoc(doc)
    const restored = parseComposerDoc(text)
    expect(serializeComposerDoc(restored)).toBe(text)
    expect(restored.content.slice(1).flatMap((block) => block.content ?? []).every((node) => node.type === 'text')).toBe(true)
    restored.content.push({ type: 'paragraph', content: [{ type: 'text', text: '继续检查' }] })
    expect(serializeComposerDoc(restored)).toBe(`${text}\n继续检查`)
  })

  it('没有路径时什么都不插', () => {
    expect(snippetParagraphsOf({ path: '  ', text: 'const a = 1' })).toEqual([])
  })

  it('空文本只插文件引用', () => {
    const blocks = snippetParagraphsOf({ path: 'src/a.ts', text: '' })
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'inlineChip', attrs: { path: 'src/a.ts', kind: 'file' } }]
    })
  })

  it('带行号时 chip 后面跟 `:起始-结束`', () => {
    expect(textsOf({ path: 'src/a.ts', text: 'a\nb', startLine: 3, endLine: 4 })).toEqual([
      '@src/a.ts:3-4',
      '```',
      'a',
      'b',
      '```'
    ])
  })

  it('围栏带语言标记', () => {
    expect(textsOf({ path: 'a.ts', text: 'x', language: 'ts' })).toEqual([
      '@a.ts',
      '```ts',
      'x',
      '```'
    ])
  })

  it('代码里有 ``` 时围栏自动加长', () => {
    const lines = textsOf({ path: 'a.md', text: '```ts\nx\n```' })
    expect(lines).toEqual(['@a.md', '````', '```ts', 'x', '```', '````'])
  })

  it('CRLF 归一成 LF，空行保留成空段落', () => {
    expect(textsOf({ path: 'a.txt', text: 'a\r\n\r\nb' })).toEqual(['@a.txt', '```', 'a', '', 'b', '```'])
  })

  it('超过上限只留引用，不把几 MB 文本塞进输入框', () => {
    const huge = 'x'.repeat(SNIPPET_MAX_CHARS + 1)
    expect(snippetParagraphsOf({ path: 'big.log', text: huge })).toHaveLength(1)
  })
})
