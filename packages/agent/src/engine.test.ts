/**
 * 引擎共享工具的最小行为测试：工具并发闸与 AI SDK 单步流 part 映射。
 * 多步执行已统一由 `./pi-engine` 的 `runPiEngine` 驱动，执行循环本身在 pi-engine.test 覆盖。
 */
import { describe, expect, it } from 'vitest'
import { adaptStreamPart, limitToolConcurrency } from './engine'

describe('limitToolConcurrency', () => {
  it('工具调用并发不超过配置上限', async () => {
    let active = 0
    let peak = 0
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    const limited = limitToolConcurrency({
      work: {
        execute: async () => {
          active += 1
          peak = Math.max(peak, active)
          await hold
          active -= 1
        }
      } as never
    }, 1)
    const execute = limited.work!.execute as (input: unknown, ctx: unknown) => Promise<unknown>
    const calls = [execute({}, {}), execute({}, {})]
    await Promise.resolve()
    await Promise.resolve()
    release()
    await Promise.all(calls)
    expect(peak).toBe(1)
  })
})

describe('adaptStreamPart', () => {
  it('映射文本、思考、工具调用与错误事件', () => {
    expect(adaptStreamPart({ type: 'text-delta', text: 'a' })).toEqual({ type: 'text-delta', delta: 'a' })
    expect(adaptStreamPart({ type: 'reasoning-delta', text: 'b' })).toEqual({ type: 'reasoning-delta', delta: 'b' })
    expect(adaptStreamPart({ type: 'tool-input-start', id: 't', toolName: 'read' }))
      .toEqual({ type: 'tool-call-delta', toolCallId: 't', toolName: 'read', inputTextDelta: '' })
    expect(adaptStreamPart({ type: 'tool-call', toolCallId: 't', toolName: 'read', input: { x: 1 } }))
      .toEqual({ type: 'tool-call', toolCallId: 't', toolName: 'read', input: { x: 1 } })
    expect(adaptStreamPart({ type: 'tool-error', toolCallId: 't', toolName: 'read', error: new Error('boom') }))
      .toEqual({ type: 'tool-result', toolCallId: 't', toolName: 'read', output: 'boom', isError: true })
    expect(adaptStreamPart({ type: 'unknown' })).toBeNull()
  })
})
