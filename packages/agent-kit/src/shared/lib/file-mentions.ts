/**
 * `@` 点名的**纯逻辑**（不碰 React / 编辑器）。
 *
 * 点名在输入框里已经是**编辑器节点**（见 `features/chat/composer-editor.tsx`），所以这里
 * 只剩输入框触发时的那点判据与几个名字工具：
 *
 * 1. 光标前是不是一个正在敲的 `@` 词（`mentionTokenAt`）—— 决定 `@` 浮层弹不弹；
 * 2. 路径 → 文件名 / 目录（`mentionNameOf` / `mentionDirOf`），chip 与浮层列表共用。
 *
 * 正文里的点名只认输入框写出去的链接形态（`[basename](./路径)`，见 `lib/composer-doc.ts`）；
 * 不再从纯文本里猜 `@路径` —— 没选中文件的 `@` 只是普通文字。
 */

/** 挂在正文里的一个 `@` 词（用户正在敲、还没选中文件的那一段） */
export interface MentionToken {
  /** `@` 后面已经敲的部分（可能是空串：刚敲下 @） */
  query: string
  /** `@` 在正文里的下标 */
  start: number
}

/**
 * 光标处是不是一个「正在输入的 @ 词」。
 *
 * 判据（缺一条都会误触发）：
 * - 从光标往回找，先遇到的 `@` 才是起点；中途撞到空白 = 不是（`hello @` 之后先打了
 *   空格再说事，不该继续挂着浮层）；
 * - `@` 紧贴在 **ASCII 字母 / 数字 / 下划线** 后面时算邮箱或标识符（`foo@bar.com`），不弹；
 *   中文 / 标点 / 空白之后照常弹 —— 中文用户常写成「看下@Event」，中间没有空格。
 */
export function mentionTokenAt(value: string, caret: number): MentionToken | null {
  if (!Number.isFinite(caret)) return null
  const end = Math.max(0, Math.min(value.length, Math.floor(caret)))
  let start = -1
  for (let i = end - 1; i >= 0; i--) {
    const ch = value[i]
    if (ch === '@') {
      start = i
      break
    }
    // 空白（含换行）出现 = 这个 @ 词已经结束，光标不在它里面
    if (/\s/.test(ch)) return null
  }
  if (start < 0) return null
  if (start > 0 && /[A-Za-z0-9_]/.test(value[start - 1])) return null
  return { query: value.slice(start + 1, end), start }
}

/** 路径的最后一段（chip 上显示的文件名） */
export function mentionNameOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut < 0 ? path : path.slice(cut + 1)
}

/** 路径里去掉最后一段（chip 上那半灰字）；根目录下的文件返回空串 */
export function mentionDirOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut < 0 ? '' : path.slice(0, cut)
}
