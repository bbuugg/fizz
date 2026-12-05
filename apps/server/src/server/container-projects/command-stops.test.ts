/** 防回归：容器派活的 taskId 先返回，停止入口必须保留到 subagent-end 才清理。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentStreamEvent } from '@fizz/contracts/types'
import { trackContainerCommandStop } from './command-stops'

describe('trackContainerCommandStop', () => {
  it('保留派活停止入口跨过句柄 tool-result，并在子智能体结束时清理', () => {
    const stopInContainer = vi.fn()
    const stops = new Map<string, () => void>()
    const start: AgentStreamEvent = {
      type: 'tool-call', toolCallId: 'delegation-1', toolName: 'agent-explorer', input: '{}'
    }
    const handleResult: AgentStreamEvent = {
      type: 'tool-result', toolCallId: 'delegation-1', toolName: 'agent-explorer', output: 'task-1'
    }

    trackContainerCommandStop(start, stops, stopInContainer)
    trackContainerCommandStop(handleResult, stops, stopInContainer)
    expect(stops.has('delegation-1')).toBe(true)
    stops.get('delegation-1')!()
    expect(stopInContainer).toHaveBeenCalledWith('delegation-1')
    expect(stops.has('delegation-1')).toBe(false)

    trackContainerCommandStop(start, stops, stopInContainer)
    const end: AgentStreamEvent = {
      type: 'subagent-end', toolCallId: 'delegation-1', status: 'aborted'
    }
    trackContainerCommandStop(end, stops, stopInContainer)
    expect(stops.has('delegation-1')).toBe(false)
  })

  it('仍在普通命令的 tool-result 到达时移除停止入口', () => {
    const stops = new Map<string, () => void>()
    const noop = vi.fn()
    trackContainerCommandStop({
      type: 'tool-call', toolCallId: 'command-1', toolName: 'run_command', input: '{}'
    }, stops, noop)
    trackContainerCommandStop({
      type: 'tool-result', toolCallId: 'command-1', toolName: 'run_command', output: 'done'
    }, stops, noop)
    expect(stops.has('command-1')).toBe(false)
  })
})
