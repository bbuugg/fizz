/**
 * 「把这段代码加到会话」的纯数据层：编辑器里的选区 / 全文 → 输入框要插入的段落。
 *
 * 单独成文件（不在 `composer-editor.tsx` 里）：那边会拉上整个 ProseMirror，
 * 而这段逻辑只是拼形状，node 环境里能直接测。
 *
 * ⚠️ 输入框的文档模型**只有段落**（`COMPOSER_EXTENSIONS` 把 `codeBlock` 关掉了），
 * 所以代码块只能写成「围栏行 + 逐行段落 + 收尾围栏」：缩进、换行都在文本里原样保留，
 * 发出去之后聊天区按 markdown 渲染成代码块，重新解析回草稿也还是这些行。
 */
import { codeFenceOf, mentionChipOf, type ComposerBlockNode, type ComposerInlineNode } from '@fizz/agent-kit/shared/lib/composer-doc'

export interface EditorSnippet {
  /** 工作区相对路径（不做归一：编辑器拿到的是文件面板的路径，本来就是规范形态） */
  path: string
  /** 代码文本；空串 = 只插文件引用（全文过大时走这条） */
  text: string
  /** 1 起的起始行；给出时 chip 后面跟 `:起始-结束`，让人对着聊天能找回原位置 */
  startLine?: number
  endLine?: number
  /** 围栏的 info string（Monaco 语言 id，如 `ts`） */
  language?: string
}

/**
 * 全文最多塞这么多字符，超过就只插文件引用。
 *
 * 输入框是 Tiptap：一次 `insertContent` 几 MB 文本会把整个面板卡住（每次按键都要重排）。
 * 文件面板本身允许读到 2 MB —— 那正好是这条上限要挡的量级。
 */
export const SNIPPET_MAX_CHARS = 20_000

function paragraphOf(text: string): ComposerBlockNode {
  return text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' }
}

/**
 * 一段代码 → 要插入的段落列表。
 *
 * 结构：`[文件 chip][:起始-结束]` 一行，空一行，围栏行 + 代码逐行 + 收尾围栏。
 * 文件 chip 用的是点名节点的 attrs —— 发出去是一条 `[名字](./路径)` 链接，点它能打开文件。
 */
export function snippetParagraphsOf(snippet: EditorSnippet): ComposerBlockNode[] {
  const path = snippet.path.trim()
  if (!path) return []
  const head: ComposerInlineNode[] = [mentionChipOf({ path, kind: 'file' })]
  if (snippet.startLine !== undefined && snippet.endLine !== undefined) {
    head.push({ type: 'text', text: `:${snippet.startLine}-${snippet.endLine}` })
  }
  const blocks: ComposerBlockNode[] = [{ type: 'paragraph', content: head }]

  const text = snippet.text.replace(/\r\n/g, '\n')
  if (!text || text.length > SNIPPET_MAX_CHARS) return blocks

  const fence = codeFenceOf(text)
  blocks.push(paragraphOf(fence + (snippet.language ?? '')))
  for (const line of text.split('\n')) blocks.push(paragraphOf(line))
  blocks.push(paragraphOf(fence))
  return blocks
}
