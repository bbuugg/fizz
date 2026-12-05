/**
 * 内置文件类工具（`write` / `edit`）的「修改前后对比」：**只从入参构造**。
 *
 * 为什么只依赖入参、不依赖工具返回值：返回值会被原样送回模型，把整文件塞进去会灌爆上下文；
 * 而入参（edit 的 old_string/new_string、write 的 content）本来就持久化在 part 里，
 * 刷新后照常能渲染。
 *
 * ⚠️ **ACP 的外部 agent 不走这里**：不少 agent 会把工具名原样报成 `edit` / `write`
 * （见 packages/acp 的 acpToolName），但入参字段是它们自己的（常见 `filePath`，甚至只有
 * `title`），照内置字段拼出来就是一个空对比 —— 卡片头上显示 `+0 −0`、正文多一块空 diff，
 * 而真正的改动在 `acpContent` 的 diff 里。所以有 `acpKind` 或 `acpContent` 的一律交给
 * ACP 那条直显路径（`renderAcpDirect`）。
 */
import { t } from '@fizz/i18n'
import { diffLines, type DiffHunk } from './diff'
import type { AgentMessagePart } from '@fizz/contracts/types'

export function builtinFileDiff(part: AgentMessagePart): {
  path: string
  hunks: DiffHunk[]
} | null {
  if (part.type !== 'tool-call') return null
  // ACP 的改动在 acpContent 里已经给全了，不走内置入参（见文件头）
  if (part.acpKind || (part.acpContent?.length ?? 0) > 0) return null
  const p = part as { toolName?: string; input?: unknown }
  const input = p.input as
    | {
        file_path?: string
        content?: string
        old_string?: string
        new_string?: string
      }
    | undefined
  if (!input) return null
  const name = p.toolName ?? ''
  const path = input.file_path ?? ''

  if (name === 'edit') {
    return {
      path,
      hunks: [
        {
          header: t('@@ 编辑 {index} @@', { index: 1 }),
          lines: diffLines(input.old_string ?? '', input.new_string ?? '')
        }
      ]
    }
  }
  if (name === 'write' && typeof input.content === 'string') {
    return {
      path,
      hunks: [{ header: t('@@ 新建 / 覆盖 @@'), lines: diffLines('', input.content) }]
    }
  }
  return null
}
