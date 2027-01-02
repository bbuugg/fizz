/** 防回归：粘贴协议由草稿、复制、标题共用；原文不可再解析，未闭合围栏不能吞正文。 */
import { describe, expect, it } from 'vitest'
import { codeFenceOf, pasteFenceText, readPasteBlock, splitPasteBlocks } from './paste-block'

describe('粘贴围栏协议', () => {
  it('围栏长过正文的反引号，写入时归一换行，读取保留缩进和空行', () => {
    const original = '  a\r\n\r\n```ts\r\nb\r\n```\r\n'
    const fenced = pasteFenceText(original)
    expect(codeFenceOf(original)).toBe('````')
    expect(readPasteBlock(fenced.split('\n'), 0)).toEqual({
      text: original.replace(/\r\n/g, '\n'), end: 7
    })
  })

  it('只认等长闭合围栏，更长的围栏仍是原文', () => {
    expect(readPasteBlock(['```pasted-text', '````', '```'], 0)).toEqual({ text: '````', end: 2 })
    expect(readPasteBlock(['```pasted-text', '原文', '````'], 0)).toBeNull()
  })

  it.each(['', '普通正文\n', '```pasted-text\n未闭合', '```ts\n代码\n```'])('非粘贴块保持一个普通文本片段：%j', (text) => {
    expect(splitPasteBlocks(text)).toEqual([{ type: 'text', text }])
  })

  it('相邻块与块外空行分别保留，块内链接 / 指针保持不透明', () => {
    const raw = '[a.ts](./src/a.ts)\n> fizz-quote://v1/id\n'
    expect(splitPasteBlocks(`\n${pasteFenceText(raw)}\n${pasteFenceText('')}\n\n尾部\n`)).toEqual([
      { type: 'text', text: '' },
      { type: 'paste', text: raw },
      { type: 'paste', text: '' },
      { type: 'text', text: '\n尾部\n' }
    ])
  })
})
