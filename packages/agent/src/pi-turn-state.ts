/** 只处理服务端私有 JSON；不要从这里静态引入 Pi SDK（Native 也会加载消息投影）。 */
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { PI_TURN_STATE, type AgentChatMessage } from '@fizz/contracts/types'

function calls(step: AssistantMessage) {
  return step.content.flatMap(p => p.type === 'toolCall' ? [p.id] : [])
}

/** 同一步并行调用必须保留在同一个 assistant 中，签名才对应原始内容。 */
export function parallelPiCalls(raw?: string) {
  const following = new Map<string, string>()
  if (raw) try {
    for (const step of JSON.parse(raw).steps as AssistantMessage[]) {
      const ids = calls(step)
      for (let i = 1; i < ids.length; i++) following.set(ids[i - 1]!, ids[i]!)
    }
  } catch { following.clear() }
  return following
}

/** 插话把一轮切成多段。按实际工具 ID 分配步骤，扩展日志只挂一次，截断历史不会携带后续步骤。 */
export function attachPiSlices(messages: AgentChatMessage[], raw: string) {
  const assistants = messages.filter(m => m.role === 'assistant')
  const last = assistants.at(-1)
  if (!last) return
  let data: { steps: AssistantMessage[]; custom: unknown[]; compaction?: { summary: string } }
  try { data = JSON.parse(raw) } catch { return }
  if (!Array.isArray(data?.steps) || !Array.isArray(data.custom) ||
      !data.steps.every(s => Array.isArray(s?.content) && s.content.every(p => p?.type))) return
  const owners = new Map<AssistantMessage, AgentChatMessage>()
  let cursor = 0
  for (const step of data.steps) {
    const batch = calls(step)
    const text = step.content.map(p => p.type === 'text' ? p.text : '').join('')
    const index = assistants.findIndex((m, i) => i >= cursor && (batch.length
      ? batch.every(id => m.parts.some(p => p.type === 'tool-call' && p.toolCallId === id))
      : !!text && m.parts.map(p => p.type === 'text' ? p.text : '').join('') === text))
    if (index < 0) continue
    owners.set(step, assistants[index]!)
    cursor = batch.length ? index : index + 1
  }
  for (const m of assistants) {
    const steps = data.steps.filter(step => owners.get(step) === m)
    const compaction = m.parts.some(p => p.type === 'compaction-summary' && p.text === data.compaction?.summary)
      ? data.compaction : undefined
    m[PI_TURN_STATE] = JSON.stringify({ ...data, steps, compaction, custom: m === last ? data.custom : [] })
  }
}
