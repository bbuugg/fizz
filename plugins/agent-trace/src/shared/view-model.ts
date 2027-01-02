/** 页面纯投影：同名并行工具按调用 ID 配对；只使用观测到的时间，不反推历史执行耗时。 */
import type { AgentTraceEvent } from '@fizz/plugin/agent-trace'
export interface TraceNode {
  id: string
  kind: string
  name: string
  at: number
  parent?: string
  engineId?: string
  step?: number
  durationMs?: number
  /** 可观测的工具调用阶段时间点；缺失阶段保持 undefined。 */
  callAt?: number
  executeStartAt?: number
  executeEndAt?: number
  resultAt?: number
  queueMs?: number
  executionMs?: number
  resultMs?: number
  totalMs?: number
  latencyMs?: number
  failed?: boolean
  data: Record<string, unknown>
}
export function traceNodes(events: AgentTraceEvent[]): TraceNode[] {
  const tools = new Map<string, TraceNode>()
  const nodes: TraceNode[] = []
  for (const event of events) {
    const d = event.data
    const kind = event.kind.replace(/^subagent:/, '')
    const toolId = typeof d.toolCallId === 'string' ? d.toolCallId : ''
    const key = `${event.parentToolCallId ?? ''}:${toolId}`
    if (['tool-call', 'tool-result', 'tool-execute-start', 'tool-execute-end'].includes(kind) && toolId) {
      let node = tools.get(key)
      if (!node) {
        node = { id: key, kind: 'tool', name: String(d.toolName ?? toolId), at: event.at, parent: event.parentToolCallId, data: {} }
        tools.set(key, node); nodes.push(node)
      }
      node.data = { ...node.data, ...d }
      if (typeof d.engineId === 'string') node.engineId = d.engineId
      if (typeof d.step === 'number') node.step = d.step
      if (typeof d.durationMs === 'number') node.durationMs = d.durationMs
      if (d.failed === true || d.isError === true) node.failed = true
      if (kind === 'tool-call') node.callAt = event.at
      if (kind === 'tool-execute-start') node.executeStartAt = event.at
      if (kind === 'tool-execute-end') {
        node.executeEndAt = event.at
        node.durationMs = typeof d.durationMs === 'number' ? d.durationMs : node.durationMs
      }
      if (kind === 'tool-result') {
        node.resultAt = event.at
        node.data.completed = true
      }
      if (node.callAt !== undefined && node.executeStartAt !== undefined) {
        node.queueMs = Math.max(0, node.executeStartAt - node.callAt)
      }
      if (node.executeStartAt !== undefined && node.executeEndAt !== undefined) {
        node.executionMs = Math.max(0, node.executeEndAt - node.executeStartAt)
      }
      if (node.executeEndAt !== undefined && node.resultAt !== undefined) {
        node.resultMs = Math.max(0, node.resultAt - node.executeEndAt)
      }
      if (node.callAt !== undefined && node.resultAt !== undefined) {
        node.totalMs = Math.max(0, node.resultAt - node.callAt)
      }
      continue
    }
    if (kind === 'step-end' || kind === 'step-first-output') {
      const step = nodes.find(n => n.kind === 'step' && n.engineId === d.engineId && n.step === d.step)
      if (step) {
        step.data = { ...step.data, ...d }
        if (typeof d.durationMs === 'number') step.durationMs = d.durationMs
        if (typeof d.latencyMs === 'number') step.latencyMs = d.latencyMs
        continue
      }
    }
    nodes.push({
      id: `event:${event.sequence}`, kind: kind === 'step-start' ? 'step' : kind,
      name: kind === 'step-start' ? String(d.model ?? '') : kind,
      at: event.at, parent: event.parentToolCallId,
      engineId: typeof d.engineId === 'string' ? d.engineId : undefined,
      step: typeof d.step === 'number' ? d.step : undefined,
      data: d
    })
  }
  // 只有 start/resolve 均存在才给出等待时长；不把缺失起点当成零。
  const waits = new Map<string, TraceNode>()
  for (const node of nodes) {
    const payload = node.data
    const confirm = payload.confirm as { id?: string } | undefined
    const followup = payload.followup as { id?: string } | undefined
    const id = String(confirm?.id ?? followup?.id ?? payload.confirmId ?? payload.followupId ?? '')
    if (node.kind === 'conversation:confirm' || node.kind === 'conversation:followup') waits.set(id, node)
    if (node.kind.endsWith('-resolved')) {
      const start = waits.get(id)
      if (start) { start.durationMs = Math.max(0, node.at - start.at); waits.delete(id) }
    }
  }
  return nodes.sort((a, b) => a.at - b.at)
}
