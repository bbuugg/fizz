/**
 * Markdown 文件预览：把工作区里的 `.md` 渲染成和聊天正文**同一套**样子。
 *
 * 共用 `lib/streamdown.ts` 的 `useStreamdownOptions()` —— 代码高亮主题 / 表格 / mermaid / cjk
 * 与 `MessageResponse`（正文）、`ReasoningContent`（思考）完全一致，不会出现「文件里的代码块
 * 和聊天里的代码块两个配色」。外壳带 `sd-md`：`styles.css` 里「代码块 / 表格收敛」那组覆盖
 * 的作用域锚点（拆卡片、单层描边、13px）。
 *
 * 图片走 Streamdown 默认渲染之外的 `MarkdownImage`（可放大 + 悬浮下载），它已被
 * `useStreamdownOptions().components.img` 接管，这里不用再配。
 *
 * 划选正文 → 通用选区气泡（`SelectionBubbleLayer`）浮出「添加到会话 / 复制」；只有调用方
 * 给了 `onInsertSnippet`（会话里的文件标签）才出现「添加到会话」。
 */
import { useRef } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { Streamdown } from 'streamdown'
import { useStreamdownOptions } from '@fizz/agent-kit/shared/lib/streamdown'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import {
  SelectionBubbleLayer,
  type SelectionBubbleAction
} from '@fizz/agent-kit/shared/components/SelectionBubble'

export function FileMarkdownPreview({
  markdown,
  className,
  path,
  onInsertSnippet
}: {
  markdown: string
  className?: string
  /** 工作区相对路径：气泡「添加到会话」的出处 */
  path?: string
  /** 「添加到会话」（会话里的文件标签才传） */
  onInsertSnippet?: (snippet: EditorSnippet) => void
}) {
  const t = useT()
  const streamdownOptions = useStreamdownOptions()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const onInsertSnippetRef = useRef(onInsertSnippet)
  onInsertSnippetRef.current = onInsertSnippet
  const actions: SelectionBubbleAction<undefined>[] = [
    ...(onInsertSnippet && path
      ? [
          {
            id: 'insert',
            label: t('添加到会话'),
            icon: <MessageSquarePlus className="size-3.5" />,
            onSelect: (_context: undefined, selection: { text: string }) =>
              onInsertSnippetRef.current?.({
                path,
                text: selection.text,
                language: 'markdown'
              })
          }
        ]
      : []),
    { id: 'copy', kind: 'copy' }
  ]
  return (
    <div ref={rootRef} className={cn('px-4 py-3', className)}>
      <Streamdown
        className="sd-md [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
        {...streamdownOptions}
      >
        {markdown}
      </Streamdown>
      <SelectionBubbleLayer scopeRef={rootRef} actions={actions} />
    </div>
  )
}
