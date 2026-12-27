/** 防回归：步骤注入不堆积、不覆盖用户消息，并且不能成为上下文压缩的用户轮次边界。 */
import { describe, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { applyStepContext, STEP_CONTEXT_MARKER } from './step-context'
import { isConversationUserMessage } from './model-messages'

describe('applyStepContext', () => {
  const history: Message[] = [{ timestamp: 0, role: 'user', content: 'task' }]

  it('首次追加，后续按标记替换；插话不丢失', () => {
    const first = applyStepContext(history, 'time A')
    const steer: Message = { timestamp: 0, role: 'user', content: 'also do this' }
    const next = applyStepContext([...first, steer], 'time B')
    expect(next).toHaveLength(3)
    expect(JSON.stringify(next)).not.toContain('time A')
    expect(JSON.stringify(next)).toContain('time B')
    expect(next[0]).toEqual(history[0])
    expect(next[2]).toBe(steer)
    expect(isConversationUserMessage(next[1]!)).toBe(false)
  })

  it('没有注入内容时不改消息；旧提示在续跑时也可被移除', () => {
    expect(applyStepContext(history, '')).toBe(history)
    expect(applyStepContext(applyStepContext(history, 'old'), '')).toEqual(history)
  })

  it('兼容字符串形状的标记，保留原生工具消息', () => {
    const tool: Message = {role:'toolResult',timestamp:0,toolCallId:'test',toolName:'read',isError:false,content:[]}
    const next = applyStepContext([
      ...history, { timestamp: 0, role: 'user', content: `${STEP_CONTEXT_MARKER}\nold` }, tool
    ], 'new')
    expect(next).toHaveLength(3)
    expect(next[2]).toBe(tool)
    expect(JSON.stringify(next)).not.toContain('old')
  })
})
