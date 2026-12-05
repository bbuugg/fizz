/**
 * 输入框的**富文本层**（Tiptap / ProseMirror）与它的受限 schema。
 *
 * ## 为什么换掉原生 textarea
 *
 * 点名 / 引用要成为正文里的**一个整体**（光标进不去、方向键一次跨过、整段删），
 * textarea 做不到 —— 早先那版靠「镜像层 + 正则判据」假装，代价是：
 * 排版必须逐字对齐、滚动要手动同步、组合期状态依赖浏览器把字同步进 value、
 * 而且 `@` 后面跟什么全凭猜。这些都是 t3code 用 Tiptap 内联 atom 节点天然解决的。
 *
 * ## schema 刻意收得很窄
 *
 * 只有「段落 + 文字 + 换行（段落切分）+ 两种自定义节点」，**没有**标题 / 列表 / 粗体 /
 * 代码 / 链接。理由：正文要发给模型，多一种节点就多一种 markdown 形态能被粘进来，
 * 模型看到的输入就悄悄变了。粘贴一律按纯文本插入（`handlePaste`），从根上堵掉。
 *
 * ## 节点与文本的对应
 *
 * 节点形状与 `lib/composer-doc.ts` 的 `ComposerDoc` 一一对应，发送 / 草稿 / 回填
 * 全靠那一层做序列化（见那边的文件头）。
 */
import { Node, mergeAttributes } from '@tiptap/core'
import {
  EditorContent,
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type NodeViewProps
} from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { X } from 'lucide-react'
import { createContext, useContext, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { mentionNameOf, mentionTokenAt } from '@fizz/agent-kit/shared/lib/file-mentions'
import { quoteBlockOf, type ComposerDoc } from '@fizz/agent-kit/shared/lib/composer-doc'

/**
 * 输入框对外的手柄。
 *
 * 为什么不把编辑器元素交出去：草稿仍然是一段文本（`value` / `onChange`），但**需要光标
 * 位置的操作**（划选引用、语音插入、聚焦）只有编辑器自己知道光标在哪儿，所以收成这几个
 * 方法。调用方（`ChatPanel` 等）只认这个方法集，不认 Tiptap。
 */
export interface ComposerHandle {
  /** 聚焦输入框（光标位置保持不变） */
  focus: () => void
  /** 此刻的正文文本（与 `value` 同一套序列化） */
  getText: () => string
  /** 划选引用：把一段原文作为引用块插到光标处 */
  insertQuote: (text: string, messageId?: string | null) => void
  /** 把一段纯文字插到光标处（换行按段落断开） */
  insertText: (text: string) => void
}

/**
 * 点名节点要调「在文件面板里打开」—— node view 挂在 ProseMirror 的 React 树里，
 * 逐层传 props 传不进去，用一层 context 交给 Composer 提供。
 *
 * 不提供（没有文件面板的宿主）时点名仍可点，只是没有动作。
 */
const MentionOpenContext = createContext<((path: string) => void) | null>(null)

export function ComposerEditorProvider({
  onOpenMention,
  children
}: {
  onOpenMention?: (path: string) => void
  children: ReactNode
}) {
  return (
    <MentionOpenContext.Provider value={onOpenMention ?? null}>
      {children}
    </MentionOpenContext.Provider>
  )
}

/**
 * 行内点名：一枚 atom 节点（`@文件名`）。
 *
 * ⚠️ 外壳必须是**纯文字 span**：`inline-flex` 或里面垫图标会让这枚内联盒子的基线落到
 * 图标底边，整块在行里偏高（用户报过）。这里连内边距都不给，观感与正文完全一致，
 * 只靠主色 + hover 下划线标识。
 *
 * `cursor-pointer` **只在真的能点开文件时**加：没有打开通道（片段渲染 / 项目管理助手）
 * 时它只是一段文字，给个手型光标等于骗人。
 */
function MentionView({ node }: NodeViewProps) {
  const t = useT()
  const onOpenMention = useContext(MentionOpenContext)
  const path = String(node.attrs.path ?? '')
  const name = mentionNameOf(path)
  return (
    <NodeViewWrapper
      as="span"
      className={
        onOpenMention
          ? 'cursor-pointer text-primary underline-offset-2 hover:underline'
          : 'text-primary underline-offset-2 hover:underline'
      }
      // 点一下打开文件；不 preventDefault 的话点下去光标会先落进节点旁边，看起来像「点错了」。
      // 没有打开通道（片段渲染 / 项目管理助手）时就不拦，让光标能落在它旁边。
      onMouseDown={(event: ReactMouseEvent) => {
        if (!onOpenMention) return
        event.preventDefault()
        onOpenMention(path)
      }}
      title={onOpenMention ? t('在文件面板中打开 {path}', { path }) : path}
    >
      @{name}
    </NodeViewWrapper>
  )
}

/**
 * 引用块：内容是可编辑的段落（不是 atom —— 用户要能改错字 / 删几行），
 * 外观是左边一条竖线；右上角在悬停时给一颗「删除整段引用」的按钮。
 */
function QuoteView({ node, editor, getPos }: NodeViewProps) {
  const t = useT()
  return (
    <NodeViewWrapper className="group/quote relative my-1 border-l-2 border-border pl-2">
      <NodeViewContent className="text-muted-foreground" />
      {/* `contentEditable={false}`：这是 UI 控件，不是正文，不能被光标走进去 */}
      <button
        type="button"
        contentEditable={false}
        aria-label={t('删除这段引用')}
        title={t('删除这段引用')}
        className="absolute -top-1 right-0 flex size-5 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/quote:opacity-100"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const at = getPos()
          if (typeof at !== 'number') return
          editor
            .chain()
            .focus()
            .deleteRange({ from: at, to: at + node.nodeSize })
            .run()
        }}
      >
        <X className="size-3.5" />
      </button>
    </NodeViewWrapper>
  )
}

/** 点名节点定义（与 `ComposerMentionNode` 同形：只有一个 `path` 属性） */
const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { path: { default: '' } }
  },
  parseHTML() {
    return [
      {
        tag: 'span[data-mention]',
        getAttrs: (element) => ({ path: (element as HTMLElement).getAttribute('data-mention') ?? '' })
      }
    ]
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes({ 'data-mention': HTMLAttributes.path, class: 'text-primary' }),
      `@${mentionNameOf(String(HTMLAttributes.path ?? ''))}`
    ]
  },
  addNodeView() {
    return ReactNodeViewRenderer(MentionView)
  }
})

/** 引用块定义（与 `ComposerQuoteNode` 同形；`messageId` 只有会话内引用时才有） */
const QuoteNode = Node.create({
  name: 'blockquote',
  group: 'block',
  content: 'paragraph+',
  defining: true,
  addAttributes() {
    return { messageId: { default: null } }
  },
  parseHTML() {
    return [
      {
        tag: 'blockquote',
        getAttrs: (element) => ({
          messageId: (element as HTMLElement).getAttribute('data-message-id')
        })
      }
    ]
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'blockquote',
      mergeAttributes({
        'data-message-id': HTMLAttributes.messageId ?? undefined,
        class: 'border-l-2 border-border pl-2'
      }),
      0
    ]
  },
  addNodeView() {
    return ReactNodeViewRenderer(QuoteView)
  }
})

/**
 * 输入框的扩展集：**只有**段落 / 文字 / 撤销重做，加上我们自己那两种节点。
 *
 * StarterKit 里其余节点全部关掉 —— 关掉不是「用不上」，而是**不许出现**：
 * 粘进来的内容一旦带标题 / 列表，序列化出去的正文就会多出 `# `、`- `，模型看到的
 * 输入形态跟着变。换行也不用 `hardBreak`：回车统一切段落，序列化就是换行。
 */
export const COMPOSER_EXTENSIONS = [
  StarterKit.configure({
    blockquote: false,
    bold: false,
    bulletList: false,
    code: false,
    codeBlock: false,
    dropcursor: false,
    gapcursor: false,
    hardBreak: false,
    heading: false,
    horizontalRule: false,
    italic: false,
    link: false,
    listItem: false,
    listKeymap: false,
    orderedList: false,
    strike: false,
    trailingNode: false,
    underline: false
  }),
  MentionNode,
  QuoteNode
]

/**
 * 编辑器本体的样式。**与 textarea 那版逐项对齐**（字号 / 行高 / 内边距 / 上限高度），
 * 换了实现不能让输入卡的高度忽然变一截。
 */
export const COMPOSER_EDITOR_CLASS =
  'max-h-40 overflow-y-auto px-3 py-2.5 text-sm leading-relaxed outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'

export function ComposerEditor({
  editor,
  compact
}: {
  editor: Editor | null
  compact: boolean
}) {
  return (
    <EditorContent
      editor={editor}
      /*
       * ⚠️ 最小高度必须落在**可编辑元素自己**（`.ProseMirror`）身上，不能挂在这层 div 上：
       * 挂在外层时，空态的 2-3 行里只有第一行是真的 contenteditable，下面那一大截是普通
       * div —— 点下去不落光标（用户报过「只有上面那一行能点」）。挂进来之后整块空白都是
       * 可编辑区，点到哪儿光标就落到最近的位置。
       */
      className={
        compact
          ? '[&_.ProseMirror]:min-h-[calc(1lh_+_1.25rem)]'
          : '[&_.ProseMirror]:min-h-[72px]'
      }
    />
  )
}

/** 光标处是不是正在敲一个 `@` 词；返回 range 供替换成节点 */
export function mentionRangeAtCaret(editor: Editor): { query: string; from: number; to: number } | null {
  const { selection } = editor.state
  if (!selection.empty) return null
  const { $from } = selection
  // 节点（点名）在 `textBetween` 里占位成一个 U+FFFC，不影响 `@` 的判据
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc')
  const token = mentionTokenAt(text, text.length)
  if (!token) return null
  const base = $from.start()
  return {
    query: token.query,
    from: base + token.start,
    to: base + token.start + 1 + token.query.length
  }
}

/** 选中文件：把正在敲的 `@词` 换成点名节点（末尾补一个空格，方便接着写） */
export function insertMentionNode(
  editor: Editor,
  range: { from: number; to: number },
  path: string
): void {
  editor
    .chain()
    .focus()
    .insertContentAt({ from: range.from, to: range.to }, [
      { type: 'mention', attrs: { path } },
      { type: 'text', text: ' ' }
    ])
    .run()
}

/**
 * 把一段文字插到光标处（语音输入 / 纯文本粘贴用）。
 *
 * 按行**逐段**插：正文里没有 `hardBreak`，多行就必须是多段（每行一次 `splitBlock`），
 * 否则序列化出去会粘成一行。不用「一次 insertContent 一个混合数组」是为了不给
 * ProseMirror 递一个「块节点插在文字中间」的切片 —— 那个边界行为不值得赌。
 */
export function insertPlainTextAt(editor: Editor, text: string): void {
  if (!text) return
  const lines = text.split('\n')
  const { $from, empty } = editor.state.selection
  if (!empty || !$from.parent.isTextblock) {
    // 选中了内容 / 光标不在文本块里（比如选中了点名节点）：整段替换。
    // 这条路径不做块切分（节点选区的 splitBlock 会炸），换行压成空格。
    editor
      .chain()
      .focus()
      .insertContent(lines.map((line) => line.trim()).filter(Boolean).join(' '))
      .run()
    return
  }
  const first = editor.chain().focus()
  if (lines[0]) first.insertContent(lines[0])
  first.run()
  for (const line of lines.slice(1)) {
    const next = editor.chain().focus().splitBlock()
    if (line) next.insertContent(line)
    next.run()
  }
}

/**
 * 划选引用：把一段原文作为引用块插到光标处。
 *
 * 插入的是「引用块 + 一个空段落」：光标落在空段落里，用户接着写的就是针对这段引用的
 * 问题，不会顶在引用块最后一行上继续写（那会被 markdown 吃进引用里）。
 */
export function insertQuoteBlock(
  editor: Editor,
  text: string,
  messageId: string | null = null
): void {
  // 没聚焦过（例如直接在消息列表里点「引用」）时，选区还停在文档开头 —— 那段引用应该
  // 落到正文末尾（用户接下来写的就是针对它的提问），不是插到最前面。
  const at = editor.isFocused
    ? { from: editor.state.selection.from, to: editor.state.selection.to }
    : (() => {
        const end = Math.max(1, editor.state.doc.content.size - 1)
        return { from: end, to: end }
      })()
  editor
    .chain()
    .focus()
    .insertContentAt(at, [quoteBlockOf(text, messageId), { type: 'paragraph' }])
    .run()
}

/** 文档 → 我们自己的 doc 形状（`getJSON()` 的返回足够，只是类型窄一点） */
export function composerDocOf(editor: Editor): ComposerDoc {
  return editor.getJSON() as unknown as ComposerDoc
}
