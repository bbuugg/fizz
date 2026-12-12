/**
 * 共享浏览器的**纯选中语义**（零 React、零 IO）。
 *
 * 单独拆出来是为了能被 vitest 直接测：Ctrl / Shift / 普通点击这三条分支最容易在
 * 「本地一份、SFTP 一份」的手抄实现里漂移（之前 SFTP 就没有 Shift 连选）。
 */
import { nameOf } from '@fizz/agent-kit/features/file-browser/paths'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'

/** 一次点击携带的修饰键（鼠标事件与键盘事件都能直接传进来） */
export interface SelectModifiers {
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

/** 可见条目：隐藏文件开关关着时藏掉 `.` 开头的项（远端没有 hidden 字段，按名字推断） */
export function visibleEntriesOf(entries: BrowserEntry[], showHidden: boolean): BrowserEntry[] {
  if (showHidden) return entries
  return entries.filter((entry) => !(entry.hidden ?? entry.name.startsWith('.')))
}

/** 一次点击后的选中集与锚点 */
export interface SelectionResult {
  selected: Set<string>
  anchor: string
}

/**
 * 点击一个条目：
 * - 普通点击 = 单选；
 * - Ctrl / ⌘ = 切换；
 * - Shift = 从锚点连选（锚点不动，与资源管理器一致）。
 *
 * `list` 是**当前可见顺序**（含隐藏过滤后的结果），Shift 连选只在这个顺序上算。
 */
export function applySelection(
  list: string[],
  selected: Set<string>,
  anchor: string | null,
  id: string,
  event: SelectModifiers
): SelectionResult {
  if (event.shiftKey && anchor != null) {
    const from = list.indexOf(anchor)
    const to = list.indexOf(id)
    if (from >= 0 && to >= 0) {
      const [lo, hi] = from < to ? [from, to] : [to, from]
      const next = new Set(selected)
      for (let i = lo; i <= hi; i++) next.add(list[i])
      return { selected: next, anchor }
    }
  }
  if (event.ctrlKey || event.metaKey) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return { selected: next, anchor: id }
  }
  return { selected: new Set([id]), anchor: id }
}

/**
 * 批量重命名的第 `index` 个新名字（1 起）。
 *
 * 与本地服务端的 `batchRename` 同一口径：`名字 (1).ext`、`名字 (2).ext`…，
 * 点开头的隐藏文件（`.env`）不拆扩展名。
 */
export function batchRenameName(path: string, base: string, index: number): string {
  const name = nameOf(path)
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot) : ''
  return `${base} (${index})${ext}`
}
