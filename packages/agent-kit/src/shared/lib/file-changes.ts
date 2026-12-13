/**
 * 一轮回复里**改了哪些文件、各增删多少行**：从工具调用推导，两种后端各一条路。
 *
 * - **内置**（`builtin` 适配器）：`write` / `edit` 的入参里有 `file_path` 与前后文本，
 *   直接算 diff；
 * - **ACP 外部 agent**：入参字段是它们自己的（`filePath` / `oldString` …），按内置字段
 *   拼是空对比（见 `file-diff.ts` 的同一段说明），但它们的 `acpContent` 里带着
 *   `type: 'diff'` 的 `path` / `oldText` / `newText` —— 以那份为准。
 *
 * 为什么从 parts 推导、而不是等模型汇报：模型不会额外总结「这次改了 N 个文件」，
 * 但工具调用一定在消息里。消息下方那张汇总卡
 * （`ai-elements/file-change-summary.tsx`）就靠这里的数据。
 *
 * ## 口径
 *
 * - **只认成功的调用**：内置走 `toolCallSucceeded`（只读模式 / 用户点拒绝返回的是正常
 *   文本，不判的话会把没写成的文件也列出来）；`isError` 的调用两边都跳过；
 * - `edit` 的增删行来自 `old_string` / `new_string` 的行级 diff（与工具卡里那张对比同一份
 *   `diffLines`，数字才对得上）；`replace_all` 只按一次替换计 —— 入参里没有原文件内容，
 *   精确不了，宁少算；
 * - `write` 只能看到**写完之后的全文**，所以算作「全是新增」：新建文件是准的，覆盖已有
 *   文件时删除数会偏少（工具结果里没有旧内容，也不该为了这个把旧文件塞回上下文）；
 * - ACP 的 diff 内容通常是整文件前后文本，直接按 `diffLines` 计；
 * - 同一文件在一轮里被改多次 → **合并成一行**，按第一次出现的顺序排。
 *
 * ⚠️ 与 `builtinFileDiff` 共用「仅内置适配器按内置字段解析」这条边界；两边都改的时候
 * 别只改一处。
 */
import type { AgentChatMessage, AgentMessagePart } from '@fizz/contracts/types'
import { diffLines, diffStat } from './diff'
import { toolDisplayAdapterIdOf } from './tool-display-adapters'
import { toolCallSucceeded } from './tool-call-status'
import { isAbsoluteFilePath, workspaceRelativePath } from './workspace-path'

/** 一条「改动的文件」：展示路径（'/' 分隔）+ 增删行数 */
export interface FileChange {
  path: string
  additions: number
  deletions: number
}

/** 统一分隔符并去掉 `./` 前缀 —— 展示与合并都按同一个形状 */
function normalizePath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\/+/, '')
}

/** 文本行数；空串算 0 行，结尾换行不算多一行 */
function lineCount(text: string): number {
  if (!text) return 0
  return text.replace(/\n$/, '').split('\n').length
}

/** 一个 ACP 工具调用里带的所有 diff（一次调用可能报多个文件） */
function acpChangesOf(part: AgentMessagePart): FileChange[] {
  if (part.type !== 'tool-call' || part.isError) return []
  const content = part.acpContent
  if (!Array.isArray(content)) return []
  const changes: FileChange[] = []
  for (const item of content) {
    if (item?.type !== 'diff') continue
    // 两边都没有文本的 diff 没有可计数的东西（常见于只有标题的占位内容）
    if (item.oldText === undefined && item.newText === undefined) continue
    const path = typeof item.path === 'string' ? normalizePath(item.path) : ''
    if (!path) continue
    const { adds, dels } = diffStat([{ lines: diffLines(item.oldText ?? '', item.newText ?? '') }])
    changes.push({ path, additions: adds, deletions: dels })
  }
  return changes
}

/** 内置 `write` / `edit` 带来的改动；不是这两个工具 / 入参不全时 null */
function builtinChangeOf(part: AgentMessagePart): FileChange | null {
  if (part.type !== 'tool-call') return null
  if (toolDisplayAdapterIdOf(part) !== 'builtin') return null
  if (!toolCallSucceeded(part)) return null
  const input = part.input
  if (!input || typeof input !== 'object') return null
  const fields = input as Record<string, unknown>
  const rawPath = fields.file_path
  if (typeof rawPath !== 'string') return null
  const path = normalizePath(rawPath)
  if (!path) return null

  if (part.toolName === 'edit') {
    const { old_string: before, new_string: after } = fields
    if (typeof before !== 'string' || typeof after !== 'string') return null
    const { adds, dels } = diffStat([{ lines: diffLines(before, after) }])
    return { path, additions: adds, deletions: dels }
  }
  if (part.toolName === 'write') {
    const content = fields.content
    if (typeof content !== 'string') return null
    return { path, additions: lineCount(content), deletions: 0 }
  }
  return null
}

/** 一个工具调用带来的改动（ACP 优先看它自己报的 diff，其余走内置字段） */
function changesOfCall(part: AgentMessagePart): FileChange[] {
  const acp = acpChangesOf(part)
  if (acp.length) return acp
  const builtin = builtinChangeOf(part)
  return builtin ? [builtin] : []
}

/**
 * 一条消息改动的文件（按首次出现顺序，同一路径合并增删）。
 *
 * 只认助手消息：用户消息不会有工具调用，早退省一次遍历。
 */
const changesCache = new WeakMap<AgentMessagePart[], FileChange[]>()

export function fileChangesOf(message: AgentChatMessage): FileChange[] {
  if (message.role !== 'assistant') return []
  const cached = changesCache.get(message.parts)
  if (cached) return cached
  const byPath = new Map<string, FileChange>()
  for (const part of message.parts) {
    for (const change of changesOfCall(part)) {
      const prev = byPath.get(change.path)
      if (prev) {
        prev.additions += change.additions
        prev.deletions += change.deletions
      } else byPath.set(change.path, change)
    }
  }
  const changes = [...byPath.values()]
  changesCache.set(message.parts, changes)
  return changes
}

/**
 * 这个路径是否落在工作区之外（卡片行首那颗「项目外」小标签）。
 *
 * 相对路径一律算工作区内（工具就是按工作区根解析的）；绝对路径要能按工作区根削出
 * 相对路径才算里面 —— 削不出来（别的盘 / 别的仓库）就是「项目外」。远端工作区的
 * 根也是绝对路径，同样适用。
 */
export function isOutsideWorkspace(path: string, root: string): boolean {
  if (!isAbsoluteFilePath(path)) return false
  return workspaceRelativePath(path, root) === null
}

/**
 * 卡片上显示的路径：工作区内给**相对路径**（与文件面板 / 工具卡同一口径，短且能直接
 * 对上），工作区外保持原样（通常是绝对路径，配合「项目外」标签）。
 */
export function fileChangeDisplayPath(path: string, root: string): string {
  return workspaceRelativePath(path, root) ?? path
}
