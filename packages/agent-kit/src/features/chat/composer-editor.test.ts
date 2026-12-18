/**
 * 防回归：引用先利用当前行剩余空间，再逐字折行；不能再被 flex / button 当成不可拆分盒子。
 * 检查共享 node view 的排版约束；Node 环境不做浏览器布局测量。
 * 粘贴原文 chip 与引用 / 点名同一档行内排版：无边框无底色、可折行。
 * 文件面板插入必须生成同一种 mention 节点，且不能替换已有选中文字或写入禁用的输入框。
 * 粘贴 atom 的纯文本剪贴板必须包含完整原文，防止复制 / 剪切后再粘贴把卡片内容丢掉。
 */
import { readFileSync } from 'node:fs'
import { getSchema, getTextBetween, getTextSerializersFromSchema } from '@tiptap/core'
import { describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/react'
import { COMPOSER_EXTENSIONS, expandPasteBlockAt, insertFileMention, insertPastedText } from './composer-editor'

const source = readFileSync(new URL('./composer-editor.tsx', import.meta.url), 'utf8')
const quoteView = source.slice(source.indexOf('function QuoteView('), source.indexOf('const QuoteNode ='))

describe('文件面板插入点名', () => {
  function fixture(editable = true, from = 8, to = 8) {
    const chain = {
      focus: vi.fn().mockReturnThis(),
      insertContentAt: vi.fn().mockReturnThis(),
      run: vi.fn()
    }
    const editor = {
      isEditable: editable,
      state: { selection: { from, to } },
      chain: vi.fn(() => chain)
    }
    return { editor, chain }
  }

  it.each(['src/main.ts', 'docs/My File.md', '资料/说明(新版).md'])('光标处插入 %s，使用节点而非普通路径文本', (path) => {
    const { editor, chain } = fixture()
    insertFileMention(editor as unknown as Editor, path)
    expect(chain.insertContentAt).toHaveBeenCalledWith({ from: 8, to: 8 }, [
      { type: 'mention', attrs: { path, kind: 'file' } },
      { type: 'text', text: ' ' }
    ])
    expect(chain.focus).toHaveBeenCalledOnce()
    expect(chain.run).toHaveBeenCalledOnce()
  })

  it('目录点名带上 kind（输入框里据此画文件夹图标）', () => {
    const { editor, chain } = fixture()
    insertFileMention(editor as unknown as Editor, 'src', 'dir')
    expect(chain.insertContentAt).toHaveBeenCalledWith({ from: 8, to: 8 }, [
      { type: 'mention', attrs: { path: 'src', kind: 'dir' } },
      { type: 'text', text: ' ' }
    ])
  })

  it('选中文字时插在选区末尾，不覆盖原稿', () => {
    const { editor, chain } = fixture(true, 2, 12)
    insertFileMention(editor as unknown as Editor, 'README.md')
    expect(chain.insertContentAt.mock.calls[0][0]).toEqual({ from: 12, to: 12 })
  })

  it('禁用编辑器或空路径不插入', () => {
    const disabled = fixture(false)
    insertFileMention(disabled.editor as unknown as Editor, 'README.md')
    expect(disabled.editor.chain).not.toHaveBeenCalled()
    const empty = fixture()
    insertFileMention(empty.editor as unknown as Editor, '')
    expect(empty.editor.chain).not.toHaveBeenCalled()
  })
})

describe('输入框文件点名行内排版', () => {
  it('可点击与不可点击的长文件名都先用当前行余量，再逐字拆行', () => {
    const mentionView = source.slice(source.indexOf('function MentionView('), source.indexOf('const MentionNode ='))
    const classes = [...mentionView.matchAll(/'([^']*text-primary[^']*)'/g)].map((match) => match[1]!.split(/\s+/))
    expect(classes).toHaveLength(2)
    for (const tokens of classes) {
      expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
      expect(tokens).not.toContain('inline-flex')
      expect(tokens).not.toContain('whitespace-nowrap')
    }
  })
})

describe('输入框引用行内排版', () => {
  it('引用外壳是真正的 inline，不再整枚移到下一行', () => {
    const wrapper = quoteView.match(/<NodeViewWrapper\b[^>]*className="([^"]+)"/)?.[1].split(/\s+/)
    expect(wrapper).toContain('inline')
    expect(wrapper).not.toContain('inline-flex')
    expect(wrapper).not.toContain('inline-block')
  })

  it('有无出处的原文预览都可拆行，长英文也能紧接已有正文', () => {
    const label = quoteView.slice(quoteView.indexOf('<span'), quoteView.indexOf('<Popover'))
    expect(label).not.toContain('<button')
    const classes = [...label.matchAll(/'([^']*text-primary[^']*)'/g)].map((match) => match[1]!.split(/\s+/))
    expect(classes).toHaveLength(2)
    for (const tokens of classes) {
      expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
      for (const forbidden of ['truncate', 'whitespace-nowrap', 'inline-flex', 'inline-block']) {
        expect(tokens).not.toContain(forbidden)
      }
    }
  })

  it('批注显示在引用位置而不是追加在原文后，完整原文可在批注弹层查看', () => {
    expect(quoteView).toContain('useQuotePreview(comment || text')
    expect(quoteView).not.toMatch(/\{comment &&\s*\(/)
    expect(quoteView).not.toMatch(/>\s*\{comment\}\s*</)
    expect(quoteView).toMatch(/<PopoverContent\b[\s\S]*?\{attrs\.text\}[\s\S]*?<Textarea/)
  })

  it('完整文本留在 DOM，预览不参与复制；行内跳转仍支持键盘', () => {
    expect(quoteView).toContain('<span className="sr-only">{text || t(\'（空引用）\')}</span>')
    expect(quoteView).toContain('aria-hidden="true" className="select-none"')
    expect(quoteView).toContain("role={canJump ? 'button' : undefined}")
    expect(quoteView).toContain("event.key === 'Enter' || event.key === ' '")
  })

  it('只有铅笔本身是小型原子盒子，不把原文一起包进去', () => {
    const trigger = quoteView.match(/<PopoverTrigger\b[\s\S]*?<\/PopoverTrigger>/)?.[0]
    expect(trigger).toMatch(/className="[^"]*\binline-block\b/)
  })
})

describe('输入框粘贴原文行内排版', () => {
  const pasteView = source.slice(source.indexOf('function PasteBlockView('), source.indexOf('const PasteBlockNode ='))

  it('外壳与 chip 都是真正的 inline，无边框无底色，不再整枚换行', () => {
    const wrapper = pasteView.match(/<NodeViewWrapper\b[^>]*className="([^"]+)"/)?.[1].split(/\s+/)
    expect(wrapper).toContain('inline')
    expect(wrapper).not.toContain('inline-flex')
    const chip = pasteView.match(/<PopoverAnchor asChild>\s*<span className="([^"]+)"/)?.[1].split(/\s+/)
    expect(chip).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
    for (const forbidden of ['inline-flex', 'border', 'bg-card', 'truncate', 'whitespace-nowrap']) {
      expect(chip).not.toContain(forbidden)
    }
  })

  it('预览可点击但仍是行内文字：不是 button、不截断，折行跟随当前行余量', () => {
    const label = pasteView.slice(pasteView.indexOf('<FileText'), pasteView.indexOf('<span className="ml-1'))
    expect(label).not.toContain('<button')
    expect(label).not.toContain('font-medium')
    const className = label.match(/role="button"[\s\S]*?className="([^"]+)"/)?.[1]
    expect(className).toBeTruthy()
    const tokens = className!.split(/\s+/)
    expect(tokens).toEqual(expect.arrayContaining(['inline', 'whitespace-normal', 'break-all']))
    for (const forbidden of ['truncate', 'whitespace-nowrap', 'inline-flex', 'inline-block']) {
      expect(tokens).not.toContain(forbidden)
    }
  })

  it('只有删除图标本身是小型原子盒子，不把预览一起包进去', () => {
    const trigger = pasteView.match(/<button\b[\s\S]*?<\/button>/)?.[0]
    expect(trigger).toMatch(/className="[^"]*\binline-block\b/)
  })

  it('预览弹层用带边框流光的玻璃外壳，并带图标 + 标题的 header', () => {
    // 玻璃外壳与边缘流光由通用 PopoverContent 统一提供，调用方不再自己再挂一层
    expect(pasteView).toContain('<PopoverContent')
    expect(pasteView).not.toContain('useGlassPanel')
    expect(pasteView).toMatch(/text-sm font-medium[^>]*>\{t\('粘贴的原文'\)\}/)
  })
})

describe('粘贴长文本', () => {
  it('复制 / 剪切混合选区时，纯文本保留每枚粘贴卡片的完整原文', () => {
    const schema = getSchema(COMPOSER_EXTENSIONS)
    const original = 'x'.repeat(800) + '\n[a.ts](./src/a.ts)\n\n末行'
    const doc = schema.nodeFromJSON({
      type: 'doc',
      content: [{ type: 'paragraph', content: [
        { type: 'text', text: 'before ' },
        { type: 'paste', attrs: { text: original } },
        { type: 'text', text: ' between ' },
        { type: 'paste', attrs: { text: '第二段\n原文' } },
        { type: 'text', text: ' after' }
      ] }]
    })
    expect(getTextBetween(doc, { from: 0, to: doc.content.size }, {
      textSerializers: getTextSerializersFromSchema(schema)
    })).toBe(`before ${original} between 第二段\n原文 after`)
  })

  function fixture(editable = true) {
    const chain = {
      focus: vi.fn().mockReturnThis(),
      insertContent: vi.fn().mockReturnThis(),
      insertContentAt: vi.fn().mockReturnThis(),
      run: vi.fn()
    }
    const editor = {
      isEditable: editable,
      state: {
        doc: { lastChild: { type: { name: 'paragraph' } }, content: { size: 4 } },
        selection: {
          empty: true,
          from: 0,
          to: 0,
          $from: { parent: { isTextblock: true }, parentOffset: 0 }
        }
      },
      commands: { focus: vi.fn(), setTextSelection: vi.fn() },
      chain: vi.fn(() => chain)
    }
    return { editor, chain }
  }

  it('够长就插成行内 paste chip 并补一个空格，光标落在 chip 之后', () => {
    const { editor, chain } = fixture()
    insertPastedText(editor as unknown as Editor, 'x'.repeat(800))
    expect(chain.insertContent).toHaveBeenCalledWith([
      { type: 'paste', attrs: { text: 'x'.repeat(800) } },
      { type: 'text', text: ' ' }
    ])
    // 行内 atom：与点名 / 引用一致，插完补空格，不再补空段落
    expect(chain.insertContentAt).not.toHaveBeenCalled()
    expect(editor.commands.setTextSelection).not.toHaveBeenCalled()
    expect(editor.commands.focus).toHaveBeenCalled()
    expect(chain.run).toHaveBeenCalled()
  })

  it('短文本照旧按普通文字插入', () => {
    const { editor, chain } = fixture()
    insertPastedText(editor as unknown as Editor, '你好')
    expect(chain.insertContent).toHaveBeenCalledWith('你好')
    expect(chain.insertContentAt).not.toHaveBeenCalled()
  })

  it('禁用时不插', () => {
    const { editor, chain } = fixture(false)
    insertPastedText(editor as unknown as Editor, 'x'.repeat(800))
    expect(chain.insertContent).not.toHaveBeenCalled()
  })

  it('「粘贴原文至输入框」把 chip 原地拆回逐行段落', () => {
    const { editor, chain } = fixture()
    const state = {
      doc: {
        nodeAt: () => ({ type: { name: 'paste' }, attrs: { text: 'a\n\nb' }, nodeSize: 6 })
      }
    }
    const target = { ...editor, state } as unknown as Editor
    expandPasteBlockAt(target, 4)
    expect(chain.insertContentAt).toHaveBeenCalledWith({ from: 4, to: 10 }, [
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'b' }] }
    ])
  })
})
