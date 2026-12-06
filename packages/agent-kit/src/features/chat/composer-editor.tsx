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
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type NodeViewProps
} from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Pencil, Quote } from 'lucide-react'
import {
  createContext,
  useContext,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import { Button } from '@fizz/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { Textarea } from '@fizz/ui/textarea'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { mentionNameOf, mentionTokenAt } from '@fizz/agent-kit/shared/lib/file-mentions'
import {
  quoteBlockOf,
  type ComposerDoc,
  type ComposerQuoteAttrs
} from '@fizz/agent-kit/shared/lib/composer-doc'
import type { QuoteDraft, QuoteMark } from '@fizz/contracts/quote-pointer'
import { useQuotePreview } from './quote-preview'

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
  /** 划选引用：把一段原文（能带出处就带上，点它能跳回去）插到光标处 */
  insertQuote: (quote: QuoteDraft) => void
  /** 把一段纯文字插到光标处（换行按段落断开） */
  insertText: (text: string) => void
}

/**
 * 点名节点要调「在文件面板里打开」、引用节点要调「跳回源消息并高亮」—— node view 挂在
 * ProseMirror 的 React 树里，逐层传 props 传不进去，用一层 context 交给 Composer 提供。
 *
 * 不提供（没有文件面板 / 消息区的宿主）时点名仍可点、引用只是不可跳转。
 */
const MentionOpenContext = createContext<((path: string) => void) | null>(null)
const QuoteOpenContext = createContext<((mark: QuoteMark) => void) | null>(null)

export function ComposerEditorProvider({
  onOpenMention,
  onOpenQuote,
  children
}: {
  onOpenMention?: (path: string) => void
  onOpenQuote?: (mark: QuoteMark) => void
  children: ReactNode
}) {
  return (
    <MentionOpenContext.Provider value={onOpenMention ?? null}>
      <QuoteOpenContext.Provider value={onOpenQuote ?? null}>
        {children}
      </QuoteOpenContext.Provider>
    </MentionOpenContext.Provider>
  )
}

/**
 * 行内点名：一枚 atom 节点（`@文件名`）。
 *
 * ⚠️ 外壳必须是**纯文字 span**：`inline-flex` 或里面垫图标会让这枚内联盒子的基线落到
 * 图标底边，整块在行里偏高（用户报过）。这里连内边距都不给，观感与正文完全一致，
 * 只靠主色 + hover 下划线标识。
 * 长文件名用 break-all：先接着当前行排，再按字符拆行，不整枚跳到下一行或横向溢出。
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
          ? 'inline cursor-pointer whitespace-normal break-all text-primary underline-offset-2 hover:underline'
          : 'inline whitespace-normal break-all text-primary underline-offset-2 hover:underline'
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

/** 点名节点定义（与 `ComposerMentionNode` 同形：只有一个 `path` 属性） */
const MentionNode = Node.create({
  name: 'mention',
  group: 'inline',
  inline: true,
  atom: true,
  /**
   * ⚠️ **不能开 `selectable`**：开着的时候，光标停在点名旁边按方向键，浏览器把光标落进
   * 这枚 `contenteditable=false` 的节点里，ProseMirror 就把它当成 `NodeSelection`。
   * 那一下有两个后果（用户报过「@xxx 不显示了，往右又出来；往左再打字就永远没了」）：
   * 1. 节点选中态的文字按 `::selection` 上色（`--primary-foreground`），而这块不可编辑
   *    区域的选中底色并不会被画出来 —— 看起来就是整枚点名凭空消失；
   * 2. 此时打字是「替换选中内容」，整枚节点连同文件路径一起被吃掉，回不来。
   * 关掉之后方向键只是普通移动光标，文字插在它前后，节点原样保留。
   */
  selectable: false,
  addAttributes() {
    return { path: { default: '' } }
  },
  /**
   * 光标紧贴点名时，退格 / Delete 一次删掉整枚节点。
   *
   * `selectable: false` 之后 ProseMirror 自带的 `selectNodeBackward` 兜底也不生效了
   * （它要求节点可选），正文中间的 chip 就只剩「拖选一段再删」一条路 —— 这里补回来。
   */
  addKeyboardShortcuts() {
    const removeAdjacent = (side: 'before' | 'after') => ({ editor }: { editor: Editor }) => {
      const { selection } = editor.state
      if (!selection.empty) return false
      const { $from } = selection
      const node = side === 'before' ? $from.nodeBefore : $from.nodeAfter
      if (!node || node.type.name !== 'mention') return false
      const from = side === 'before' ? $from.pos - node.nodeSize : $from.pos
      editor.view.dispatch(editor.state.tr.delete(from, from + node.nodeSize))
      return true
    }
    return { Backspace: removeAdjacent('before'), Delete: removeAdjacent('after') }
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

/**
 * 引用：正文里一枚**行内** chip（不可编辑内容，原文 / 出处 / 批注都在 attrs 里）。
 *
 * ## 为什么是行内 chip
 *
 * 引用要像普通文字一样排在句子里：一行可以有多个、前后继续写字、太长就截断。块级引用
 * （`> 原文`）做不到 —— 一条占一行，长一点就把输入框撑成一片灰条。
 *
 * 原文放进 attrs 之后，整条引用就是一个 `atom` 节点：光标进不去、方向键跨过、退格整段删。
 *
 * ## 外观
 *
 * 前面一枚引号图标（一眼看出这是引用），后面显示原文预览，批注文字跟在原文后，不替换原文。
 * 完整原文保留在 attrs、DOM 与 tooltip 里，也能点铅笔在弹层中查看。
 * 铅笔**常驻**：批注是这个 chip 的半个功能，藏进 hover 等于让只有触屏的设备根本点不到
 * （手机上永远没有 hover）。它做成淡灰小图标，不抢文字的分量。
 *
 * **不加底色、不加内边距**，与 `@文件` 点名同一档：主色文字 + hover 下划线就是它的全部
 * 标识（曾经铺一层 `bg-foreground/5`，输入框里像塞了一排按钮，与正文脱节）。
 * 展示版本按 20rem / 输入框宽度限长，超出省略；完整原文另留在 sr-only 中。
 * 外壳与文字都必须是真正的 inline：inline-flex / inline-block / 原生 button 都是原子盒子，
 * 会在当前行放不下时整枚换行。inline 则先用当前行余量，长英文也可拆行，批注与铅笔接在末尾。
 *
 * ## 批注存在哪
 *
 * 存在节点自己的 `comment` attrs 上（不再借用「引用后面那段正文」）：批注跟着引用走，
 * 引用被删 / 被移动时批注不会孤零零留在原地。写进正文时它是链接地址里的 `c` 参数，
 * 消息里的 chip 与发给模型的文本都从那里取。
 */
function QuoteView({ node, updateAttributes }: NodeViewProps) {
  const t = useT()
  const onOpenQuote = useContext(QuoteOpenContext)
  const attrs = node.attrs as ComposerQuoteAttrs
  const [commentOpen, setCommentOpen] = useState(false)
  const [draft, setDraft] = useState('')
  /** 压平硬换行；软换行交给浏览器，完整原文仍保留在节点与弹层。 */
  const text = attrs.text.replace(/\s+/g, ' ').trim()
  const comment = (attrs.comment ?? '').replace(/\s+/g, ' ').trim()
  const preview = useQuotePreview(text || t('（空引用）'))
  const mark: QuoteMark | null = attrs.messageId
    ? {
        messageId: attrs.messageId,
        text: attrs.text,
        start: attrs.start ?? 0,
        end: attrs.end ?? 0,
        prefix: attrs.prefix,
        suffix: attrs.suffix,
        source: attrs.source,
        comment: attrs.comment ?? ''
      }
    : null
  const canJump = Boolean(mark && onOpenQuote)

  const saveComment = (value: string): void => {
    updateAttributes({ comment: value.trim() })
    setCommentOpen(false)
  }

  return (
    <NodeViewWrapper
      as="span"
      className="inline"
      data-quote-chip=""
    >
      <span
        ref={preview.ref}
        role={canJump ? 'button' : undefined}
        tabIndex={canJump ? 0 : undefined}
        // 不拦 mousedown：点下去光标会先落进引用旁边，看起来像点错了
        onMouseDown={(event: ReactMouseEvent) => event.preventDefault()}
        onClick={() => {
          if (mark) onOpenQuote?.(mark)
        }}
        onKeyDown={(event) => {
          if (canJump && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            if (mark) onOpenQuote?.(mark)
          }
        }}
        title={comment ? `${text}\n\n${comment}` : text}
        className={
          canJump
            ? 'mx-0.5 inline cursor-pointer whitespace-normal break-all rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring'
            : 'mx-0.5 inline whitespace-normal break-all text-primary'
        }
      >
        <Quote aria-hidden="true" className="mr-0.5 inline size-3 align-[-0.15em]" />
        <span className="sr-only">{text || t('（空引用）')}</span>
        <span aria-hidden="true" className="select-none">{preview.text}</span>
      </span>
      {comment && (
        <span className="ml-1 inline whitespace-normal break-all text-foreground" title={attrs.comment ?? ''}>
          {comment}
        </span>
      )}
      <Popover
        open={commentOpen}
        onOpenChange={(open) => {
          // 打开时现读节点上的批注，关掉不保留草稿
          if (open) setDraft(attrs.comment ?? '')
          setCommentOpen(open)
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('添加批注')}
            title={t('添加批注')}
            onMouseDown={(event: ReactMouseEvent) => event.preventDefault()}
            className="ml-0.5 inline-block rounded p-0.5 align-middle text-muted-foreground hover:text-foreground"
          >
            <Pencil className="size-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-80 gap-2">
          <div className="max-h-32 overflow-y-auto whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {attrs.text}
          </div>
          <Textarea
            variant="muted"
            autoFocus
            value={draft}
            placeholder={t('添加批注（可选）…')}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                saveComment(draft)
              }
            }}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCommentOpen(false)}>
              {t('取消')}
            </Button>
            <Button size="sm" onClick={() => saveComment(draft)}>
              {t('保存')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  )
}

/** 引用节点定义（与 `ComposerQuoteNode` 同形：原文 / 出处 / 批注全在 attrs 里） */
const QuoteNode = Node.create({
  name: 'quote',
  group: 'inline',
  inline: true,
  atom: true,
  /**
   * ⚠️ 与点名节点同一条：开 `selectable` 会让光标落进这个不可编辑的节点里，
   * 打字时整枚引用被「替换选中内容」吃掉。
   */
  selectable: false,
  addAttributes() {
    return {
      text: { default: '' },
      messageId: { default: null },
      start: { default: null },
      end: { default: null },
      prefix: { default: '' },
      suffix: { default: '' },
      source: { default: '' },
      comment: { default: '' }
    }
  },
  /**
   * 紧贴引用时退格 / Delete 一次删掉整枚。
   *
   * 引用是 atom、没有可选中的「内容」，`selectNodeBackward` 那套帮不上忙；
   * 不补这条的话删一条引用只能拖选。
   */
  addKeyboardShortcuts() {
    const removeAdjacent = (side: 'before' | 'after') => ({ editor }: { editor: Editor }) => {
      const { selection } = editor.state
      if (!selection.empty) return false
      const { $from } = selection
      const node = side === 'before' ? $from.nodeBefore : $from.nodeAfter
      if (!node || node.type.name !== 'quote') return false
      const from = side === 'before' ? $from.pos - node.nodeSize : $from.pos
      editor.view.dispatch(editor.state.tr.delete(from, from + node.nodeSize))
      return true
    }
    return { Backspace: removeAdjacent('before'), Delete: removeAdjacent('after') }
  },
  parseHTML() {
    return [{ tag: 'span[data-quote-chip]' }]
  },
  renderHTML({ HTMLAttributes }) {
    // 只用于复制 / 调试：正文形态由 `composer-doc.ts` 负责，不走 DOM 序列化
    return [
      'span',
      mergeAttributes({ class: 'text-primary' }),
      String(HTMLAttributes.text ?? '')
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
 * 划选引用：把一段原文（带出处就带上）作为引用插到光标处。
 *
 * 插入的是「引用 + 一个空格」：引用是行内的，光标停在它后面，用户接着写的就是针对这段
 * 引用的提问（批注走 chip 上那颗铅笔，见 `QuoteView` 的注释）。
 */
export function insertQuoteBlock(editor: Editor, quote: QuoteDraft): void {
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
    .insertContentAt(at, [quoteBlockOf(quote.text, quote.mark), { type: 'text', text: ' ' }])
    .run()
}

/** 文档 → 我们自己的 doc 形状（`getJSON()` 的返回足够，只是类型窄一点） */
export function composerDocOf(editor: Editor): ComposerDoc {
  return editor.getJSON() as unknown as ComposerDoc
}
