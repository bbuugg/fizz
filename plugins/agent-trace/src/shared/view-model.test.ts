/** 防回归：同名工具并行、子智能体和模型步骤必须按稳定 ID 独立关联；不虚构工具耗时。 */
import { describe, expect, it } from 'vitest'
import type { AgentTraceEvent } from '@fizz/plugin/agent-trace'
import { traceNodes } from './view-model'
let sequence = 0
const event = (kind: string, data: Record<string, unknown>, parentToolCallId?: string): AgentTraceEvent => ({
  version: 1, sequence: ++sequence, conversationId: 'c', requestId: 'r', at: sequence * 10, kind, data, parentToolCallId
})
describe('traceNodes', () => {
  it('并行同名工具的输入输出分别配对', () => {
    const nodes = traceNodes([
      event('tool-call', { toolCallId: 'a', toolName: 'read', input: 'one' }),
      event('tool-call', { toolCallId: 'b', toolName: 'read', input: 'two' }),
      event('tool-result', { toolCallId: 'b', output: 'second', isError: true }),
      event('tool-execute-end', { toolCallId: 'a', durationMs: 20 }),
      event('tool-result', { toolCallId: 'a', output: 'first' })
    ])
    expect(nodes).toHaveLength(2)
    expect(nodes[0]!.data.output).toBe('first')
    expect(nodes[0]!.durationMs).toBe(20)
    expect(nodes[1]!.data.output).toBe('second')
    expect(nodes[1]!.failed).toBe(true)
    expect(nodes[1]!.durationMs).toBeUndefined()
  })
  it('子智能体同 ID 工具与父工具不冲突', () => {
    const nodes = traceNodes([
      event('tool-call', { toolCallId: 'a' }),
      event('subagent:tool-call', { toolCallId: 'a' }, 'parent'),
      event('subagent:tool-result', { toolCallId: 'a', output: 1 }, 'parent')
    ])
    expect(nodes).toHaveLength(2)
    expect(nodes[0]!.data.output).toBeUndefined()
    expect(nodes[1]!.data.output).toBe(1)
  })
  it('步骤测量按 engineId + step 合并，不和其它模型请求混合', () => {
    const nodes = traceNodes([
      event('step-start', { engineId: 'a', step: 0 }), event('step-start', { engineId: 'b', step: 0 }),
      event('step-first-output', { engineId: 'a', step: 0, latencyMs: 3 }),
      event('step-end', { engineId: 'b', step: 0, durationMs: 42, usage: { outputTokens: 2 } })
    ])
    expect(nodes).toHaveLength(2)
    expect(nodes[0]!.latencyMs).toBe(3)
    expect(nodes[0]!.durationMs).toBeUndefined()
    expect(nodes[1]!.durationMs).toBe(42)
  })
  it('为单个工具调用计算调用、排队、执行、结果处理和总耗时', () => {
    const nodes = traceNodes([
      { ...event('tool-call', { toolCallId: 'phase', toolName: 'shell', input: { command: 'echo ok' }}), at: 100 },
      { ...event('tool-execute-start', { toolCallId: 'phase', toolName: 'shell' }), at: 180 },
      { ...event('tool-execute-end', { toolCallId: 'phase', toolName: 'shell', durationMs: 220 }), at: 400 },
      { ...event('tool-result', { toolCallId: 'phase', toolName: 'shell', output: 'ok' }), at: 435 }
    ])
    expect(nodes[0]).toMatchObject({ callAt: 100, executeStartAt: 180, executeEndAt: 400, resultAt: 435,
      queueMs: 80, executionMs: 220, resultMs: 35, totalMs: 335 })
  })

  it('阶段缺少任一端点时不把未知耗时当成零', () => {
    const nodes = traceNodes([
      { ...event('tool-call', { toolCallId: 'partial', toolName: 'read' }), at: 100 },
      { ...event('tool-result', { toolCallId: 'partial', toolName: 'read', output: 'ok' }), at: 150 }
    ])
    expect(nodes[0]!.totalMs).toBe(50)
    expect(nodes[0]!.queueMs).toBeUndefined()
    expect(nodes[0]!.executionMs).toBeUndefined()
    expect(nodes[0]!.resultMs).toBeUndefined()
  })

  it('同名并行工具的阶段数据不会交叉', () => {
    const nodes = traceNodes([
      { ...event('tool-call', { toolCallId: 'a', toolName: 'read' }), at: 10 },
      { ...event('tool-call', { toolCallId: 'b', toolName: 'read' }), at: 20 },
      { ...event('tool-execute-start', { toolCallId: 'a' }), at: 30 },
      { ...event('tool-execute-start', { toolCallId: 'b' }), at: 40 },
      { ...event('tool-result', { toolCallId: 'a', output: 'a' }), at: 50 },
      { ...event('tool-result', { toolCallId: 'b', output: 'b' }), at: 70 }
    ])
    expect(nodes[0]!.queueMs).toBe(20)
    expect(nodes[1]!.queueMs).toBe(20)
    expect(nodes[0]!.totalMs).toBe(40)
    expect(nodes[1]!.totalMs).toBe(50)
  })
  it('审批只有起止成对才显示等待时间', () => {
    const nodes = traceNodes([
      event('conversation:confirm', { confirm: { id: 'ask' } }),
      event('conversation:confirm-resolved', { confirmId: 'ask' })
    ])
    expect(nodes[0]!.durationMs).toBe(10)
  })
})
