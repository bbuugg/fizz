/**
 * 防回归：引用 / 技能 / 文件 / 目录必须共用同一个行内 atom 节点（`inlineChip`），
 * 不再分别维护 `mention` 与 `quote` 两套节点、退格快捷键或 `beforeinput` 补丁。
 * 插入节点 + 分隔空格 + 光标位置统一走 `insertInlineChip`；文本协议与历史草稿保持兼容。
 * 粘贴原文 chip 行内排版与纯文本剪贴板契约保持不变。
 */
import { readFileSync } from 'node:fs'
import { getSchema, getTextBetween, getTextSerializersFromSchema } from '@tiptap/core'
import { describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/react'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { parseComposerDoc, quoteBlockOf, serializeComposerDoc } from '@fizz/agent-kit/shared/lib/composer-doc'
import {
  COMPOSER_EXTENSIONS,
  expandPasteBlockAt,
  handleInlineChipBackspace,
  inlineChipBackspaceRange,
  insertFileMention,
  insertMentionNode,
  insertPastedText,
  insertQuoteBlock
} from './composer-editor'

const source = readFileSync(new URL('./composer-editor.tsx', import.meta.url), 'utf8')
const mentionChipBody = source.slice(source.indexOf('function MentionChipBody('), source.indexOf('function QuoteChipBody('))
const quoteChipBody = source.slice(source.indexOf('function QuoteChipBody('), source.indexOf('function inlineChipKindOf('))
const inlineChipView = source.slice(source.indexOf('function InlineChipView('), source.indexOf('const InlineChipNode ='))

describe('统一 InlineChip 编辑器节点', () => {
  const schema = getSchema(COMPOSER_EXTENSIONS)

  it('schema 里只有一种引用/点名节点：inlineChip（atom、行内、不可选中）', () => {
    const type = schema.nodes.inlineChip
    expect(type).toBeDefined()
    expect(schema.nodes.mention).toBeUndefined()
    expect(schema.nodes.quote).toBeUndefined()
    expect(type.isAtom).toBe(true)
    expect(type.isInline).toBe(true)
    expect(type.spec.selectable).toBe(false)
  })

  it('Backspace 快捷键与软键盘 beforeinput 共用同一范围函数，不再给单个 kind 单独写退格', () => {
    const nodeBlock = source.slice(source.indexOf('const InlineChipNode ='), source.indexOf('const PasteBlockNode ='))
    expect(nodeBlock).toContain('beforeinput: handleInlineChipBackspace')
    expect(nodeBlock).toContain('inlineChipBackspaceRange(editor.state.doc, editor.state.selection)')
  })

  it('四种 kind 在 Tiptap 文档里都是 inlineChip，序列化回正文协议不变', () => {
    const text = '看 [a.ts](./src/a.ts) [src](./src/) [review](./@fizz-mention/skill/review) [原文](./fizz-quote?s=0&e=0&p=&q=)'
    const tiptapDoc = schema.nodeFromJSON(parseComposerDoc(text))
    const chipKinds: string[] = []
    tiptapDoc.descendants((node) => {
      if (node.type.name === 'inlineChip') chipKinds.push(String(node.attrs.kind))
      else expect(['doc', 'paragraph', 'text']).toContain(node.type.name)
    })
    expect(chipKinds.sort()).toEqual(['dir', 'file', 'quote', 'skill'])
    expect(serializeComposerDoc(tiptapDoc.toJSON() as unknown as ReturnType<typeof parseComposerDoc>)).toBe(text)
  })

  it('引用与点名共享同一个 inline NodeViewWrapper 外壳与 sr-only 选区边界', () => {
    expect(inlineChipView).toContain('<NodeViewWrapper as="span" className="inline" data-inline-chip=""')
    expect(inlineChipView).toContain('<QuoteChipBody')
    expect(inlineChipView).toContain('<MentionChipBody')
    expect(inlineChipView).not.toContain('inline-flex')
    for (const body of [mentionChipBody, quoteChipBody]) {
      expect(body).toContain('className="sr-only"')
      expect(body).toContain('aria-hidden="true" className="select-none"')
    }
  })
})

// 防回归：Android 删 chip 触发 ProseMirror 50ms blur/focus 兜底导致键盘先关再开；
// 只删分隔空格让光标贴到 contenteditable=false 边界导致键盘关闭。
describe('统一 InlineChip 软键盘退格', () => {
  const schema = getSchema(COMPOSER_EXTENSIONS)
  function fixture(kind: string, opts: { text?: string; caretAfterText?: number; before?: string } = {}) {
    const text = opts.text ?? ' '
    const children = [
      ...(opts.before ? [schema.text(opts.before)] : []),
      schema.node('inlineChip', { kind, path: 'src', id: 'review', label: 'review', text: 'review' }),
      ...(text ? [schema.text(text)] : [])
    ]
    const doc = schema.node('doc', null, [schema.node('paragraph', null, children)])
    const nodeSize = children[opts.before ? 1 : 0]!.nodeSize
    const startPos = opts.before ? 1 + opts.before.length : 1
    const pos = startPos + nodeSize + (opts.caretAfterText ?? text.length)
    const view = {
      editable: true,
      composing: true, // Android 输入法常长期处于 composing；接管逻辑不能因此被跳过
      state: EditorState.create({ doc, selection: TextSelection.create(doc, pos) }),
      dispatch: vi.fn(function (this: { state: EditorState }, tr: import('@tiptap/pm/state').Transaction) {
        this.state = this.state.apply(tr)
      })
    }
    const event = {
      inputType: 'deleteContentBackward',
      cancelable: true,
      isComposing: false,
      preventDefault: vi.fn()
    }
    return {
      view,
      event,
      startPos,
      nodeSize,
      back: () => handleInlineChipBackspace(view as unknown as EditorView, event as unknown as InputEvent)
    }
  }

  it.each(['quote', 'skill', 'file', 'dir'])('%s：光标紧贴 chip 时一次删掉整枚 chip，不依赖 ProseMirror 的 blur/focus 兜底', (kind) => {
    const { back, view, event } = fixture(kind, { text: '' })
    expect(back()).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(view.dispatch).toHaveBeenCalledOnce()
    expect(view.state.doc.firstChild?.childCount).toBe(0)
    expect(view.state.selection.$from.nodeBefore?.type.name).not.toBe('inlineChip')
  })

  it.each(['quote', 'skill', 'file', 'dir'])('%s：光标紧跟分隔空格时 chip + 空格一起删，光标不会贴到不可编辑节点上', (kind) => {
    const { back, view, event } = fixture(kind, { before: '看 ' })
    expect(back()).toBe(true)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(view.state.doc.textContent).toBe('看 ')
    expect(view.state.selection.$from.nodeBefore?.type.name).toBe('text')
    expect(view.state.selection.$from.parent.textContent).toBe('看 ')
  })

  it('后面还有第二个空格时只交原生删一个空格，不连带删 chip', () => {
    const { back, view } = fixture('file', { text: '  ', caretAfterText: 2 })
    expect(inlineChipBackspaceRange(view.state.doc, view.state.selection)).toBeNull()
    expect(back()).toBe(false)
    expect(view.dispatch).not.toHaveBeenCalled()
  })

  it('普通文字后、非空选区、非 Backspace inputType 都不接管', () => {
    expect(fixture('file', { text: 'ab' }).back()).toBe(false)
    const nonBack = fixture('file')
    nonBack.event.inputType = 'insertText'
    expect(nonBack.back()).toBe(false)
    const nonEmpty = fixture('file')
    const pos = nonEmpty.view.state.selection.from
    nonEmpty.view.state = nonEmpty.view.state.apply(
      nonEmpty.view.state.tr.setSelection(TextSelection.create(nonEmpty.view.state.doc, pos - 2, pos))
    )
    expect(nonEmpty.back()).toBe(false)
    expect(nonEmpty.event.preventDefault).not.toHaveBeenCalled()
  })

  it('不可取消的 beforeinput：返回 true 拦住 blur/focus 兜底，但不自行派事务避免二次删除', () => {
    const { back, view, event } = fixture('skill')
    event.cancelable = false
    expect(back()).toBe(true)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(view.dispatch).not.toHaveBeenCalled()
  })
})

describe('统一 chip 插入链路', () => {
  function fixture(editable = true, from = 8, to = 8, isFocused = true, docSize = 20) {
    const chain = {
      focus: vi.fn().mockReturnThis(),
      insertContent: vi.fn().mockReturnThis(),
      insertContentAt: vi.fn().mockReturnThis(),
      run: vi.fn()
    }
    const editor = {
      isEditable: editable,
      isFocused,
      state: { selection: { from, to }, doc: { content: { size: docSize } } },
      chain: vi.fn(() => chain)
    }
    return { editor, chain }
  }

  it.each(['src/main.ts', 'docs/My File.md', '资料/说明(新版).md'])('文件面板插入 %s：统一 inlineChip + 空格', (path) => {
    const { editor, chain } = fixture()
    insertFileMention(editor as unknown as Editor, path)
    expect(chain.insertContentAt).toHaveBeenCalledWith({ from: 8, to: 8 }, [
      { type: 'inlineChip', attrs: { kind: 'file', path } },
      { type: 'text', text: ' ' }
    ])
    expect(chain.focus).toHaveBeenCalledOnce()
    expect(chain.run).toHaveBeenCalledOnce()
  })

  it('目录点名带上 kind，技能点名带 id + label', () => {
    const dir = fixture()
    insertFileMention(dir.editor as unknown as Editor, 'src', 'dir')
    expect(dir.chain.insertContentAt.mock.calls[0][1][0]).toEqual({
      type: 'inlineChip',
      attrs: { kind: 'dir', path: 'src' }
    })

    const skill = fixture()
    insertMentionNode(skill.editor as unknown as Editor, { from: 3, to: 8 }, { kind: 'skill', id: 'review', label: 'review' })
    expect(skill.chain.insertContentAt).toHaveBeenCalledWith({ from: 3, to: 8 }, [
      { type: 'inlineChip', attrs: { kind: 'skill', id: 'review', label: 'review' } },
      { type: 'text', text: ' ' }
    ])
  })

  it('引用与文件面板点名在未选中文字时走同一个光标位置', () => {
    const quote = fixture()
    insertQuoteBlock(quote.editor as unknown as Editor, { text: '原文' } as Parameters<typeof insertQuoteBlock>[1])
    expect(quote.chain.insertContentAt).toHaveBeenCalledWith({ from: 8, to: 8 }, [
      quoteBlockOf('原文', null),
      { type: 'text', text: ' ' }
    ])

    const file = fixture()
    insertFileMention(file.editor as unknown as Editor, 'a.ts')
    expect(file.chain.insertContentAt.mock.calls[0][0]).toEqual(quote.chain.insertContentAt.mock.calls[0][0])
  })

  it('选中文字时外部插入落在选区末尾、不覆盖原稿；未聚焦时落到文档末尾', () => {
    const selected = fixture(true, 2, 12)
    insertFileMention(selected.editor as unknown as Editor, 'README.md')
    expect(selected.chain.insertContentAt.mock.calls[0][0]).toEqual({ from: 12, to: 12 })

    const unfocused = fixture(true, 0, 0, false, 40)
    insertQuoteBlock(unfocused.editor as unknown as Editor, { text: '原文' } as Parameters<typeof insertQuoteBlock>[1])
    expect(unfocused.chain.insertContentAt.mock.calls[0][0]).toEqual({ from: 39, to: 39 })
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
    const classes = [...mentionChipBody.matchAll(/'([^']*text-primary[^']*)'/g)].map((match) => match[1]!.split(/\s+/))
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
    const wrapper = inlineChipView.match(/<NodeViewWrapper\b[^>]*className="([^"]+)"/)?.[1].split(/\s+/)
    expect(wrapper).toContain('inline')
    expect(wrapper).not.toContain('inline-flex')
    expect(wrapper).not.toContain('inline-block')
  })

  it('有无出处的原文预览都可拆行，长英文也能紧接已有正文', () => {
    const label = quoteChipBody.slice(quoteChipBody.indexOf('<span'), quoteChipBody.indexOf('<Popover'))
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
    expect(quoteChipBody).toContain('useQuotePreview(comment || text')
    expect(quoteChipBody).not.toMatch(/\{comment &&\s*\(/)
    expect(quoteChipBody).not.toMatch(/>\s*\{comment\}\s*</)
    expect(quoteChipBody).toMatch(/<PopoverContent\b[\s\S]*?\{attrs\.text\}[\s\S]*?<Textarea/)
  })

  it('完整文本留在 DOM，预览不参与复制；行内跳转仍支持键盘', () => {
    expect(quoteChipBody).toContain('<span className="sr-only">{text || t(\'（空引用）\')}</span>')
    expect(quoteChipBody).toContain('aria-hidden="true" className="select-none"')
    expect(quoteChipBody).toContain("role={canJump ? 'button' : undefined}")
    expect(quoteChipBody).toContain("event.key === 'Enter' || event.key === ' '")
  })

  it('只有铅笔本身是小型原子盒子，不把原文一起包进去', () => {
    const trigger = quoteChipBody.match(/<PopoverTrigger\b[\s\S]*?<\/PopoverTrigger>/)?.[0]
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
