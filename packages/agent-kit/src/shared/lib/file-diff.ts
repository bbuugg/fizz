/**
 * 内置文件类工具（`write` / `edit`）的「修改前后对比」：**只从入参构造**。
 *
 * 为什么只依赖入参、不依赖工具返回值：返回值会被原样送回模型，把整文件塞进去会灌爆上下文；
 * 而入参（edit 的 edits / old_string / new_string、write 的 content）本来就持久化在 part 里，
 * 刷新后照常能渲染。
 *
 * ⚠️ **ACP 的外部 agent 不走这里**：不少 agent 会把工具名原样报成 `edit` / `write`
 * （见 packages/acp 的 acpToolName），但入参字段是它们自己的（常见 `filePath`，甚至只有
 * `title`），照内置字段拼出来就是一个空对比 —— 卡片头上显示 `+0 −0`、正文多一块空 diff，
 * 而真正的改动在 `acpContent` 的 diff 里。适配器来源不是 `builtin` 时一律交给外部
 * agent 的直显路径（`renderAcpDirect` 或通用适配器）。
 */
import { diffLines, type DiffHunk } from './diff'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import { toolDisplayAdapterIdOf } from './tool-display-adapters'

/** 内置 edit 入参里的一条替换（`edits[]` 或旧版 `old_string` / `new_string`） */
export interface BuiltinEditSpec {
  old_string: string
  new_string: string
}

/**
 * 从内置 edit 入参里抽出所有替换项：优先 `edits[]`，否则按旧版单条字段。
 * 字段不全的项直接忽略（工具侧会拒绝这种调用，这里只是不让 UI 崩）。
 */
export function builtinEditSpecs(fields: Record<string, unknown>): BuiltinEditSpec[] {
  const edits = fields.edits
  if (Array.isArray(edits) && edits.length > 0) {
    const specs: BuiltinEditSpec[] = []
    for (const item of edits) {
      if (!item || typeof item !== 'object') continue
      const { old_string: before, new_string: after } = item as Record<string, unknown>
      if (typeof before === 'string' && typeof after === 'string') {
        specs.push({ old_string: before, new_string: after })
      }
    }
    return specs
  }
  const before = fields.old_string
  const after = fields.new_string
  if (typeof before === 'string' && typeof after === 'string') {
    return [{ old_string: before, new_string: after }]
  }
  return []
}

export function builtinFileDiff(part: AgentMessagePart): {
  path: string
  hunks: DiffHunk[]
} | null {
  if (part.type !== 'tool-call') return null
  // 只有内置适配器声明的输入形状才按内置字段生成 diff；外部 Agent 由自己的适配器处理。
  if (toolDisplayAdapterIdOf(part) !== 'builtin') return null
  const p = part as { toolName?: string; input?: unknown }
  const input = p.input as Record<string, unknown> | undefined
  if (!input) return null
  const name = p.toolName ?? ''
  const path = typeof input.file_path === 'string' ? input.file_path : ''

  if (name === 'edit') {
    const specs = builtinEditSpecs(input)
    return {
      path,
      hunks: specs.map((spec) => ({
        lines: diffLines(spec.old_string, spec.new_string)
      }))
    }
  }
  if (name === 'write' && typeof input.content === 'string') {
    return {
      path,
      hunks: [{ lines: diffLines('', input.content) }]
    }
  }
  return null
}
