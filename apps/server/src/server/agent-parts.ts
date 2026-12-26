/**
 * 流事件 → 消息 parts 的折叠，普通会话和容器工作区共用落盘格式。
 *
 * 纯内存操作:不 emit、不落盘 —— 事件下发与持久化由调用方自己做。
 */
import type { AgentChatMessage, AgentMessagePart, AgentStreamEvent } from '@fizz/contracts/types'
import { appendPartDelta, foldCompactionEvent, mergeAcpToolContent, preserveCompactionSummary, ERROR_TEXT_PREFIX } from '@fizz/contracts/types'

/**
 * 错误占位的文本 part（`⚠️ ` 前缀，渲染成醒目的一段）。
 *
 * 前缀与前端 `shared/lib/parts.ts` 共用 contracts 里那个常量：客户端靠它把这段文本认成
 * 「错误」并挂上「重新加载」按钮（历史里只有纯文本，没有独立 part 类型可认）。
 */
export function errorPart(message: string): AgentMessagePart {
  return { type: 'text', text: `${ERROR_TEXT_PREFIX}${message}` }
}

/** 助手正文的摘要:取第一段文本(截断)当通知正文 */
export function excerptOf(parts: AgentChatMessage['parts'], max = 120): string | undefined {
  const first = parts.find((p) => p.type === 'text' && p.text.trim())
  if (!first || first.type !== 'text') return undefined
  const text = first.text.trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/**
 * 把一条流事件折叠进 parts 数组(原地修改)。
 *
 * - delta 类:合并进本步内最近的一条同类型 part(见 `appendPartDelta`),没有就新建;
 * - file-part:agent 回传的图片(ACP 多模态输出),**整块追加**成 `file`,不参与文本合并;
 * - tool-call:按 toolCallId 更新或追加;
 * - tool-result:按 toolCallId 回填输出;
 * - tool-call-delta:只喂流式渲染,不进落盘形状(落盘以完整 tool-call 的 input 为准);
 * - subagent-start / subagent-event / subagent-end:派活卡上的**子智能体过程记录**,
 *   子 run 的事件递归折叠进 `part.delegation.parts`(与主消息同一套形状,所以**会落盘**);
 * - retry:整轮重来丢掉失败尝试已累积的输出;断点续跑(`resume`)只回滚到最后一个工具结果;
 * - finish / context-usage:不产生 part(finish 的 usage 由调用方自行采集)。
 */
export function foldEventIntoParts(parts: AgentMessagePart[], event: AgentStreamEvent): void {
  if (event.type === 'compaction-delta' || event.type === 'compaction-end' || event.type === 'compaction-abort') {
    // 压缩摘要随本轮助手消息落盘：刷新后仍能看见、且模型上下文重建时认得这个锚点
    foldCompactionEvent(parts, event)
  } else if (event.type === 'text-delta' || event.type === 'reasoning-delta') {
    // 合并口径见 `appendPartDelta`：思考与正文交替流（ACP 常见）时也必须各自收成一条，
    // 否则一段正文会被拆成十几条 part，渲染端每段思考都单独成一个「思考过程」分组。
    appendPartDelta(parts, event.type === 'text-delta' ? 'text' : 'reasoning', event.delta)
  } else if (event.type === 'file-part') {
    // agent 回传的图片（ACP 多模态输出）：与用户附件同一个 part 形状，渲染端复用
    // `FilePartView`。`url` 是 data URL（见 `AgentStreamEvent.file-part` 的注释）。
    parts.push({ type: 'file', name: event.name, mediaType: event.mediaType, url: event.url })
  } else if (event.type === 'tool-call') {
    const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
    if (index >= 0) {
      const call = parts[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      const acpContent = mergeAcpToolContent(call.acpContent, event.acpContent)
      parts[index] = {
        ...call,
        toolName: call.toolName && call.toolName !== 'tool' ? call.toolName : event.toolName,
        input: { ...(call.input ?? {}), ...(event.input ?? {}) },
        ...(event.toolAdapterId || call.toolAdapterId
          ? { toolAdapterId: event.toolAdapterId ?? call.toolAdapterId }
          : {}),
        ...(event.toolAdapterProfile || call.toolAdapterProfile
          ? { toolAdapterProfile: event.toolAdapterProfile ?? call.toolAdapterProfile }
          : {}),
        ...(event.acpKind || call.acpKind ? { acpKind: event.acpKind ?? call.acpKind } : {}),
        // 完成时的结果文本不能把前面已经收到的 diff 顶掉（见 mergeAcpToolContent）
        ...(acpContent ? { acpContent } : {}),
        // agent 的展示标题单独存(ACP 的 title 不是工具名,可能是整段命令)
        ...(event.title || call.title ? { title: event.title ?? call.title } : {}),
        // 步骤标题（插件 `tool:annotate`）：后到的覆盖，落盘后刷新仍能显示
        ...(event.label || call.label ? { label: event.label ?? call.label } : {}),
        // 插件工具声明的展示元数据：落盘后刷新仍能还原工具卡标题与图标
        ...(event.toolLabel || call.toolLabel ? { toolLabel: event.toolLabel ?? call.toolLabel } : {}),
        ...(event.toolIcon || call.toolIcon ? { toolIcon: event.toolIcon ?? call.toolIcon } : {}),
        ...(event.toolPluginId || call.toolPluginId
          ? { toolPluginId: event.toolPluginId ?? call.toolPluginId }
          : {})
      }
    } else {
      parts.push({
        type: 'tool-call',
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        input: event.input,
        ...(event.toolAdapterId ? { toolAdapterId: event.toolAdapterId } : {}),
        ...(event.toolAdapterProfile ? { toolAdapterProfile: event.toolAdapterProfile } : {}),
        ...(event.acpKind ? { acpKind: event.acpKind } : {}),
        ...(event.acpContent ? { acpContent: event.acpContent } : {}),
        ...(event.title ? { title: event.title } : {}),
        ...(event.label ? { label: event.label } : {}),
        ...(event.toolLabel ? { toolLabel: event.toolLabel } : {}),
        ...(event.toolIcon ? { toolIcon: event.toolIcon } : {}),
        ...(event.toolPluginId ? { toolPluginId: event.toolPluginId } : {})
      })
    }
  } else if (event.type === 'tool-result') {
    const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
    if (index >= 0) {
      // 收窄成 tool-call 变体再写 `output` / `isError`：这两个字段就定义在它上面
      // （见 contracts 的 AgentMessagePart），不需要再强转整个 union。
      const call = parts[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      parts[index] = {
        ...call,
        output: event.output,
        ...(event.isError ? { isError: true } : {})
      }
    } else {
      parts.push({
        type: 'tool-result',
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        output: event.output,
        ...(event.isError ? { isError: true } : {})
      })
    }
  } else if (event.type === 'subagent-start') {
    /**
     * 派活开跑:在**派活卡**上建一份过程记录。找不到卡就丢弃 —— 父侧 tool-call 一定
     * 先于 start 到达(引擎先发 tool-call 才开始执行工具),丢了只是少一份过程记录。
     */
    const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
    if (index < 0) return
    const call = parts[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
    parts[index] = {
      ...call,
      delegation: {
        subagentId: event.subagentId,
        ...(event.name ? { name: event.name } : {}),
        task: event.task,
        parts: [],
        status: 'running',
        startedAt: Date.now()
      }
    }
  } else if (event.type === 'subagent-event') {
    // 子 run 的过程事件:递归折叠进它自己那份 parts —— 与主消息用**同一个函数**,
    // 这正是「勾进子智能体后看到的消息流和主任务完全一样」的保证。
    const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
    if (index < 0) return
    const call = parts[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
    if (!call.delegation) return
    foldEventIntoParts(call.delegation.parts, event.event)
  } else if (event.type === 'subagent-end') {
    const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
    if (index < 0) return
    const call = parts[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
    if (!call.delegation) return
    parts[index] = {
      ...call,
      delegation: {
        ...call.delegation,
        status: event.status,
        ...(event.taskId ? { backgroundTaskId: event.taskId } : {}),
        ...(event.result !== undefined ? { result: event.result } : {}),
        endedAt: Date.now()
      }
    }
  } else if (event.type === 'error') {
    parts.push(errorPart(event.message))
  } else if (event.type === 'retry') {
    // 重试有两种,对已累积内容的影响不同:
    // - 整轮重来:丢掉失败尝试已累积的全部输出(避免正文重复);
    // - 断点续跑(`resume`):模型接着失败那一步跑,已完成的步骤它看得见 —— 全清会让落盘
    //   内容比上下文少一截,只回滚到最后一个已落定的工具结果(它之后属于失败的那一步)。
    // 两种都不落成 part,只把这一帧下发给前端(它据此显示「第 N 次重试」并按同样规则回滚)。
    const original = [...parts]
    if (event.resume) truncateToLastSettledTool(parts)
    else parts.length = 0
    const restored = preserveCompactionSummary(original, parts)
    if (restored !== parts) parts.push(...restored.slice(parts.length))
  }
}

/**
 * 回滚到最后一个**已落定**的工具结果(含),其后的一律丢掉。
 *
 * 断点续跑的边界就是工具结果:失败那一步可能已经吐了半截正文 / 半个工具调用参数,
 * 这些模型会重新生成,留着就会和新的增量重复。一个已落定的工具都没有时清空 —— 那种
 * 情况本来就没有断点,退回「整轮重来」是安全的。
 */
function truncateToLastSettledTool(parts: AgentMessagePart[]): void {
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (!part) continue
    // tool-result 是「找不到对应 tool-call」时的兜底 part，它本身就是落定的结果
    if (part.type === 'tool-result') {
      parts.length = i + 1
      return
    }
    if (part.type === 'tool-call' && part.output !== undefined) {
      parts.length = i + 1
      return
    }
  }
  parts.length = 0
}
