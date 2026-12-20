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
import { FileText, Pencil, Quote, X } from 'lucide-react'
import {
  createContext,
  useContext,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode
} from 'react'
import { Button } from '@fizz/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { Textarea } from '@fizz/ui/textarea'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { FileTypeIcon } from '@fizz/agent-kit/features/files/FileTreeRow'
import { mentionNameOf, mentionTokenAt } from '@fizz/agent-kit/shared/lib/file-mentions'
import {
  quoteBlockOf,
  type ComposerDoc,
  type ComposerQuoteAttrs
} from '@fizz/agent-kit/shared/lib/composer-doc'
import { snippetParagraphsOf, type EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import {
  pasteBlockOf,
  pastePreviewOf,
  pasteStatsOf
} from '@fizz/agent-kit/shared/lib/paste-block'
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
  attachFiles: (files: File[]) => boolean
  /** 文件面板点名：在光标后插入文件 / 文件夹节点，不替换已选中的草稿文字 */
  insertMention: (path: string, kind?: 'file' | 'dir') => void
  /**
   * 编辑器「添加文本 / 选区到会话」：插文件 chip + 一段围栏代码（形状见
   * `shared/lib/editor-snippet.ts`）。同样不替换已有选中文字。
   */
  insertSnippet: (snippet: EditorSnippet) => void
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
 * 行内点名：一枚 atom 节点（图标 + 文件名）。
 *
 * ⚠️ 外壳必须是**纯文字 span**，图标用 `inline-block` + 负的 `vertical-align` 贴在基线上：
 * 直接上 `inline-flex` 会让整个内联盒子的基线落到图标底边，整块在行里偏高（用户报过）。
 * 长文件名用 break-all：先接着当前行排，再按字符拆行，不整枚跳到下一行或横向溢出。
 *
 * 目录只做展示（文件夹图标），**不做可点**：文件面板的「打开」只认文件，给个手型光标
 * 却弹「不支持预览」比不可点更糟。
 *
 * `cursor-pointer` **只在真的能点开文件时**加：没有打开通道（片段渲染 / 终端助手）
 * 时它只是一段文字，给个手型光标等于骗人。
 */
function MentionView({ node }: NodeViewProps) {
  const t = useT()
  const onOpenMention = useContext(MentionOpenContext)
  const path = String(node.attrs.path ?? '')
  const kind = node.attrs.kind === 'dir' ? 'dir' : 'file'
  const name = mentionNameOf(path)
  const openable = kind === 'file' && !!onOpenMention
  return (
    <NodeViewWrapper
      as="span"
      className={
        openable
          ? 'inline cursor-pointer whitespace-normal break-all text-primary underline-offset-2 hover:underline'
          : 'inline whitespace-normal break-all text-primary'
      }
      // 点一下打开文件；不 preventDefault 的话点下去光标会先落进节点旁边，看起来像「点错了」。
      // 没有打开通道（片段渲染 / 终端助手）时就不拦，让光标能落在它旁边。
      onMouseDown={(event: ReactMouseEvent) => {
        if (!openable) return
        event.preventDefault()
        onOpenMention(path)
      }}
      title={openable ? t('在文件面板中打开 {path}', { path }) : path}
    >
      <span className="mr-0.5 inline-block align-[-0.125em]" aria-hidden="true">
        <FileTypeIcon name={name} kind={kind} className="size-[1em]" />
      </span>
      {name}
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
    return {
      path: { default: '' },
      /**
       * `file` / `dir`：决定图标（文件夹 vs 按类型）与「能不能点开」。
       * 老草稿 / 老消息没有这个属性，按文件处理。
       */
      kind: { default: 'file' }
    }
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
        getAttrs: (element) => {
          const el = element as HTMLElement
          return {
            path: el.getAttribute('data-mention') ?? '',
            kind: el.getAttribute('data-mention-kind') === 'dir' ? 'dir' : 'file'
          }
        }
      }
    ]
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'span',
      mergeAttributes({
        'data-mention': HTMLAttributes.path,
        'data-mention-kind': HTMLAttributes.kind,
        class: 'text-primary'
      }),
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
 * 前面一枚引号图标（一眼看出这是引用），后面显示预览：有批注时显示批注，没有才显示原文。
 * 完整原文保留在 attrs、DOM 与 tooltip 里，也能点铅笔在弹层中查看。
 * 铅笔**常驻**：批注是这个 chip 的半个功能，藏进 hover 等于让只有触屏的设备根本点不到
 * （手机上永远没有 hover）。它做成淡灰小图标，不抢文字的分量。
 *
 * **不加底色、不加内边距**，与 `@文件` 点名同一档：主色文字 + hover 下划线就是它的全部
 * 标识（曾经铺一层 `bg-foreground/5`，输入框里像塞了一排按钮，与正文脱节）。
 * 展示版本按 20rem / 输入框宽度限长，超出省略；完整原文另留在 sr-only 中。
 * 外壳与文字都必须是真正的 inline：inline-flex / inline-block / 原生 button 都是原子盒子，
 * 会在当前行放不下时整枚换行。inline 则先用当前行余量，长英文也可拆行，铅笔接在末尾。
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
  const preview = useQuotePreview(comment || text || t('（空引用）'))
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
 * 粘贴的一大段原文：**行内**紧凑 chip，能和提示词排在同一句里。
 *
 * ## 为什么是行内
 *
 * 早先是块级卡片（独占一行、两行高），用户嫌「一行只能放一个、光标还经常找不到」。
 * 改成行内 chip 后能和正文混排，光标在它前后自然流动；原文仍完整存在节点 attrs 里，
 * 序列化时由 `composer-doc.ts` 从段落拆成围栏块（发给模型的原文不受影响）。
 *
 * ## 外观
 *
 * 与引用 / `@文件` 同一档：**无边框、无底色**，主色文字 + hover 下划线就是全部标识
 * （曾经是一张带边框卡片的芯片，一排粘贴块像在输入框里塞了按钮）。
 * 外壳与预览文字都是真正的 `inline`，先用当前行余量、放不下再逐字折行；统计与删除
 * 图标接在末尾，只有它们本身是小型原子盒子。预览不再 `truncate`：折成卡片前本就只留
 * 一行预览（`pastePreviewOf` 最多 80 字），折行比横向截断更容易读全。
 *
 * ## 三个动作
 *
 * - 点预览：弹层看全文（长文本在输入框里看不全）；
 * - 弹层里「粘贴原文至输入框」：把 chip 原地拆回普通段落，要改原文时走这条；
 * - chip 右侧 X（hover 显形）/ 弹层里「删除」：整枚删掉。
 *
 * 行内 atom 的退格 / Delete 由 ProseMirror 天然处理（光标贴住 chip 按一下即删），
 * 不再需要块级那版自定义快捷键。
 */
function PasteBlockView({ node, editor, getPos, deleteNode }: NodeViewProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const text = typeof node.attrs.text === 'string' ? node.attrs.text : ''
  const preview = pastePreviewOf(text)
  const stats = pasteStatsOf(text)

  /** 按钮上的 mousedown 一律拦下：光标不该因为点 chip 动作而跳到别处 */
  const keepSelection = (event: ReactMouseEvent) => event.preventDefault()

  const expand = (): void => {
    // 先关弹层：chip 一换掉，这颗节点连同 Popover 一起被卸载，别在卸载后再 setState
    setOpen(false)
    const pos = typeof getPos === 'function' ? getPos() : undefined
    if (typeof pos === 'number') expandPasteBlockAt(editor, pos)
  }

  return (
    <NodeViewWrapper as="span" data-paste-block="" className="inline">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <span className="group/paste mx-0.5 inline whitespace-normal break-all text-primary">
            <FileText aria-hidden="true" className="mr-0.5 inline size-3 align-[-0.15em]" />
            <span
              role="button"
              tabIndex={0}
              title={t('预览原文')}
              onMouseDown={keepSelection}
              onClick={() => setOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setOpen(true)
                }
              }}
              className="inline cursor-pointer whitespace-normal break-all underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {preview || t('粘贴的原文')}
            </span>
            <span className="ml-1 inline text-xs text-muted-foreground">
              {t('{lines} 行 · {chars} 字', { lines: stats.lines, chars: stats.chars })}
            </span>
            {/* 触屏没有 hover：删除在预览弹层里也有一颗，这里只在指针设备上显形 */}
            <button
              type="button"
              aria-label={t('删除')}
              title={t('删除')}
              onMouseDown={keepSelection}
              onClick={() => deleteNode()}
              className="ml-0.5 inline-block rounded p-0.5 align-middle text-muted-foreground opacity-0 transition-opacity group-hover/paste:opacity-100 focus-visible:opacity-100 hover:text-foreground [&>svg]:size-3"
            >
              <X />
            </button>
          </span>
        </PopoverAnchor>
        <PopoverContent
          side="top"
          align="start"
          className={cn('w-[min(34rem,calc(100vw-2rem))] gap-0 overflow-hidden rounded-xl p-0')}
        >
          {/* 标题栏与状态栏「保活的终端」弹层同一套：图标 + 标题 + 行尾统计 */}
          <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
            <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{t('粘贴的原文')}</div>
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('{lines} 行 · {chars} 字', { lines: stats.lines, chars: stats.chars })}
            </span>
          </div>
          <div className="px-3 pb-3">
            <div className="max-h-[46vh] overflow-y-auto rounded-md bg-muted/30 p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
              {text}
            </div>
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={expand}>
                {t('粘贴原文至输入框')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setOpen(false)
                  deleteNode()
                }}
              >
                {t('删除')}
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </NodeViewWrapper>
  )
}

/**
 * 粘贴块节点定义（与 `ComposerPasteNode` 同形：原文整段在 `text` 属性里）。
 *
 * **行内** atom：做成 chip 跟提示词排在同一句里（块级卡片独占一行、光标还容易找不到，
 * 用户报过）。序列化时由 `composer-doc.ts` 把它从段落里拆成围栏块，原文照样完整。
 */
const PasteBlockNode = Node.create({
  name: 'paste',
  group: 'inline',
  inline: true,
  atom: true,
  /**
   * 与行内节点同一条：`selectable` 开着会冒出选中描边，打字时还可能被「替换选中内容」
   * 吃掉整块。删除走卡片上的 X 与下面那两条退格快捷键。
   */
  selectable: false,
  draggable: false,
  addAttributes() {
    return {
      text: { default: '' }
    }
  },
  /** 光标在段落最边上时，退格 / Delete 一次删掉相邻的整块 */
  // 行内 atom：退格 / Delete 由 ProseMirror 天然处理（光标贴住 chip 按一下即删），
  // 不再需要块级那版「删相邻块」的自定义快捷键。
  parseHTML() {
    return [
      {
        tag: 'div[data-paste-block]',
        getAttrs: (element) => ({ text: (element as HTMLElement).textContent ?? '' })
      }
    ]
  },
  renderHTML({ HTMLAttributes }) {
    // 只用于复制 / 调试：正文形态由 `composer-doc.ts` 的围栏块负责，不走 DOM 序列化
    return [
      'div',
      mergeAttributes({ 'data-paste-block': '' }),
      String(HTMLAttributes.text ?? '')
    ]
  },
  // Tiptap 的 text/plain 剪贴板不走 renderHTML；atom 没有子文本，必须显式提供原文。
  renderText({ node }) {
    return String(node.attrs.text ?? '')
  },
  addNodeView() {
    return ReactNodeViewRenderer(PasteBlockView)
  }
})

/**
 * 输入框的扩展集：**只有**段落 / 文字 / 撤销重做，加上我们自己那三种节点。
 *
 * `trailingNode` **要开着**（StarterKit 默认就是开）：文档末尾是粘贴块时，它会自动补一个
 * 空段落 —— 块级 atom 后面本来没有可落光标的位置，不补的话贴完卡片就没处写提示词。
 * 只有「段落 + 粘贴块」两种块，所以它不会在别的场景凭空加段落。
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
    underline: false
  }),
  MentionNode,
  QuoteNode,
  PasteBlockNode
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
          ? '[&_.ProseMirror]:min-h-[calc(2lh_+_1.25rem)]'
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

/** 选中文件 / 文件夹：把正在敲的 `@词` 换成点名节点（末尾补一个空格，方便接着写） */
export function insertMentionNode(
  editor: Editor,
  range: { from: number; to: number },
  path: string,
  kind: 'file' | 'dir' = 'file'
): void {
  editor
    .chain()
    .focus()
    .insertContentAt({ from: range.from, to: range.to }, [
      { type: 'mention', attrs: { path, kind } },
      { type: 'text', text: ' ' }
    ])
    .run()
}

/** 外部文件面板的点名不消费 `@搜索词`，也不覆盖输入框里尚被选中的文字。 */
export function insertFileMention(editor: Editor, path: string, kind: 'file' | 'dir' = 'file'): void {
  if (!editor.isEditable || !path) return
  const at = editor.state.selection.to
  insertMentionNode(editor, { from: at, to: at }, path, kind)
}

/**
 * 编辑器右键「添加文本 / 选区到会话」：在光标后插文件 chip + 围栏代码。
 *
 * 不替换选中的草稿文字（与点名同一个理由）：插进来的是**多个块**，在文字块中间替换选区
 * 会把段落拆成什么样，不值得赌；用户随后的输入自然接在代码块后面。
 */
export function insertSnippetBlock(editor: Editor, snippet: EditorSnippet): void {
  if (!editor.isEditable) return
  const blocks = snippetParagraphsOf(snippet)
  if (!blocks.length) return
  const at = editor.state.selection.to
  editor.chain().focus().insertContentAt(at, blocks).run()
}

/**
 * 粘贴一段文本：够长就折成卡片块，短的就还是普通正文。
 *
 * 判据与卡片预览都在 `shared/lib/paste-block.ts`（纯函数，能单测）。块插在**当前选区**处：
 * 用户选中一段再粘贴时，那段被替换掉，与浏览器的粘贴语义一致。
 */
export function insertPastedText(editor: Editor, text: string): void {
  if (!text || !editor.isEditable) return
  const block = pasteBlockOf(text)
  if (!block) {
    insertPlainTextAt(editor, text)
    return
  }
  // 行内 atom：与点名 / 引用一致，插完后补一个空格，光标落在空格之后，接着写提示词即可
  editor.chain().focus().insertContent([block, { type: 'text', text: ' ' }]).run()
  editor.commands.focus()
}

/**
 * 卡片上的「粘贴原文至输入框」：把块原地拆回普通段落（每行一段，空行留空段落）。
 *
 * 不复用 `insertPlainTextAt`：那是「在光标处插入」，这里要**替换**一个已经存在的块，
 * 位置由卡片自己（`getPos`）给，用户的光标可能在别处。
 */
export function expandPasteBlockAt(editor: Editor, pos: number): void {
  if (!editor.isEditable) return
  const node = editor.state.doc.nodeAt(pos)
  if (!node || node.type.name !== 'paste') return
  const text = String(node.attrs.text ?? '')
  const blocks = text
    .split('\n')
    .map((line) =>
      line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }
    )
  editor
    .chain()
    .focus()
    .insertContentAt({ from: pos, to: pos + node.nodeSize }, blocks)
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
