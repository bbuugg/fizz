/** 插件的动态状态只进消息尾部，用内容标记更新，不能改系统提示词或拆开工具调用与结果。 */
import type { ModelMessage } from 'ai'

export const STEP_CONTEXT_MARKER = '[System notice: step context]'
export const LOOP_GUARD_MARKER = '[System notice: loop guard]'

/** SDK 会把 prepareStep 返回的消息带到下一步。压缩、断点和插话处理之前先撤掉临时提醒。 */
export function withoutLoopHint(messages: ModelMessage[]): ModelMessage[] {
  const isHint = (message: ModelMessage) => message.role === 'user' &&
    typeof message.content === 'string' && message.content.startsWith(LOOP_GUARD_MARKER)
  return messages.some(isHint) ? messages.filter(message => !isHint(message)) : messages
}

export function applyStepContext(messages: ModelMessage[], text: string): ModelMessage[] {
  const isContext = (message: ModelMessage): boolean => {
    if (message.role !== 'user') return false
    const content = typeof message.content === 'string'
      ? message.content : message.content.find((part) => part.type === 'text')?.text ?? ''
    return content.startsWith(STEP_CONTEXT_MARKER)
  }
  const index = messages.findLastIndex(isContext)
  if (!text) return index < 0 ? messages : messages.filter((message) => !isContext(message))
  const reminder: ModelMessage = {
    role: 'user',
    content: `${STEP_CONTEXT_MARKER} Runtime status, not a new user request. Continue the original task; do not repeat this notice.\n${text}`
  }
  const out = [...messages]
  if (index < 0) out.push(reminder)
  else out[index] = reminder
  return out
}
