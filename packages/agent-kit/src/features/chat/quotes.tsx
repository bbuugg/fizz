/**
 * 引用消息的划选浮层：在消息里划选一段文字 → 浮出「引用 / 复制」两颗按钮。
 *
 * 浮层本身是通用的 `SelectionBubbleLayer`（`shared/components/SelectionBubble.tsx`）——
 * 文件面板的 Markdown 预览、diff 正文共用同一套落定 / 定位 / 复制回执，这里只负责把
 * 选区收窄到「助手普通输出正文」并捕获引用出处。
 *
 * 点「引用」只把**原文**交出去，由调用方插到输入框光标处（`ComposerHandle.insertQuote`
 * → `composer-editor.tsx` 的 `insertQuoteBlock`）—— 引用是输入框里的一枚行内节点，
 * 发送时序列化成一枚 `./fizz-quote?…` 链接（见 `lib/composer-doc.ts`），不是另挂一份状态。
 */
import { useRef, type RefObject } from 'react'
import { Quote } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { QuoteDraft } from '@fizz/contracts/quote-pointer'
import { captureQuoteSelector } from '@fizz/agent-kit/shared/lib/quote-text'
import {
  SelectionBubbleLayer,
  type SelectionBubbleAction,
  type SelectionInfo
} from '@fizz/agent-kit/shared/components/SelectionBubble'

/** 仅允许选区完全落在同一块助手输出文本内，避免引用用户消息、思考或工具过程。 */
export function isQuoteSelectionAllowed(
  messageRole: string | null,
  startRoot: Element | null,
  endRoot: Element | null,
  commonAncestor: Node | null
): boolean {
  return (
    messageRole === 'assistant' &&
    startRoot !== null &&
    startRoot === endRoot &&
    commonAncestor !== null &&
    startRoot.contains(commonAncestor)
  )
}

/** 这条选区是否归消息引用浮层：必须落在助手输出正文的同一文本块内。 */
function acceptsQuoteSelection(selection: SelectionInfo): boolean {
  const startRoot = selection.startElement.closest('[data-quote-selectable]')
  const endRoot = selection.endElement.closest('[data-quote-selectable]') ?? null
  const messageEl = startRoot?.closest('[data-message-id]') ?? null
  if (!messageEl) return false
  return isQuoteSelectionAllowed(
    messageEl.getAttribute('data-role'),
    startRoot,
    endRoot,
    selection.range.commonAncestorContainer
  )
}

/** 落定时捕获引用出处（消息 id + 渲染后正文偏移 / 上下文 + 来源标签）。 */
function captureQuote(selection: SelectionInfo): QuoteDraft | null {
  const messageEl = selection.startElement.closest('[data-message-id]')
  if (!messageEl) return null
  /*
    出处：源消息 id + 那段在**渲染后正文**里的偏移 / 上下文（见 `quote-text.ts`）。
    量不到（跨消息划选 / 没有 `data-quote-root`）就当普通引用 —— 还能引用，只是不可跳转。
    `data-quote-source` 是纯显示用的来源标签（工具卡上的文件名），拿不到就空着。

    ⚠️ 只在真正落定 / 展开时捕获，不要放到滚动跟随里：`captureQuoteSelector` 会把
    整棵消息 DOM 读成纯文本，带大段粘贴原文 / 几百步过程的会话里每帧都做一遍会直接卡死。
  */
  const root = messageEl.querySelector<HTMLElement>('[data-quote-root]')
  const selector = root ? captureQuoteSelector(root, selection.range) : null
  const messageId = messageEl.getAttribute('data-message-id') ?? ''
  return {
    text: selection.text,
    mark:
      selector && messageId
        ? {
            ...selector,
            messageId,
            source:
              selection.startElement.closest('[data-quote-source]')?.getAttribute('data-quote-source') ?? '',
            comment: ''
          }
        : null
  }
}

/**
 * 消息区划选 → 浮出「引用 / 复制」两颗按钮。
 *
 * 只**读**选区，不改选中策略：消息正文本来就可选（`.sd-md` / `pre` 在 `styles.css`
 * 的白名单里），缺的只是这两个入口。浮层挂 `body` + `position: fixed` —— 消息区是
 * 滚动容器，挂在它里面会被祖先裁剪、还会跟着滚。
 */
export function MessageQuoteLayer({
  onQuote,
  scopeRef
}: {
  /**
   * 把划走的原文交出去（调用方插到输入框光标处）。
   *
   * 除了原文还带着**出处**（源消息 id + 那段在消息里的偏移 / 上下文 + 显示用的来源标签）——
   * 没有它，输入框里的引用点一下就不知道要跳回哪儿。
   */
  onQuote: (quote: QuoteDraft) => void
  /**
   * 这一栏会话视图的根节点：分屏时两栏各挂一套浮层，而选区事件是**全局**的 ——
   * 必须只认「落在这棵子树里」的消息，否则两栏同时弹（叠在一起），顶层那颗按钮
   * 点下去就写进了另一栏的输入框。
   *
   * 不传 = 不限制（单栏 / 片段渲染场景）。
   */
  scopeRef?: RefObject<HTMLElement | null>
}) {
  const t = useT()
  const onQuoteRef = useRef(onQuote)
  onQuoteRef.current = onQuote
  const actions: SelectionBubbleAction<QuoteDraft>[] = [
    {
      id: 'quote',
      label: t('引用'),
      icon: <Quote className="size-3.5" />,
      onSelect: (draft) => onQuoteRef.current(draft)
    },
    { id: 'copy', kind: 'copy' }
  ]
  return (
    <SelectionBubbleLayer<QuoteDraft>
      scopeRef={scopeRef}
      accept={acceptsQuoteSelection}
      capture={captureQuote}
      actions={actions}
    />
  )
}
