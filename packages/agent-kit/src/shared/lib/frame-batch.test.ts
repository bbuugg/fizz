/**
 * 客户端帧合批必须守住流式工具的来源元数据。
 * 防止 ACP 参数 delta 被合并后丢掉 profile，导致预览短暂套用内置或通用字段。
 */
import { describe, expect, it } from 'vitest'
import type { ChatStreamFrame } from '@fizz/contracts/agent-api'
import { mergeDeltaFrames } from './frame-batch'

const frame = (event: ChatStreamFrame['event']): ChatStreamFrame => ({
  type: 'event',
  requestId: 'req-1',
  event
})

describe('mergeDeltaFrames', () => {
  it('retains adapter identity and profile when merging tool input deltas', () => {
    const merged = mergeDeltaFrames(
      frame({
        type: 'tool-call-delta',
        toolCallId: 'call-1',
        toolName: 'read',
        toolAdapterId: 'acp:agent-1',
        toolAdapterProfile: 'open_code',
        inputTextDelta: '{"pa'
      }),
      frame({
        type: 'tool-call-delta',
        toolCallId: 'call-1',
        inputTextDelta: 'th":"a.ts"}'
      })
    )

    expect(merged).toEqual(frame({
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolName: 'read',
      toolAdapterId: 'acp:agent-1',
      toolAdapterProfile: 'open_code',
      inputTextDelta: '{"path":"a.ts"}'
    }))
  })

  it('does not merge deltas with conflicting source identities', () => {
    const first = frame({
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolAdapterId: 'builtin',
      inputTextDelta: '{'
    })
    const second = frame({
      type: 'tool-call-delta',
      toolCallId: 'call-1',
      toolAdapterId: 'acp:agent-1',
      inputTextDelta: '}'
    })
    expect(mergeDeltaFrames(first, second)).toBeNull()
  })
})
