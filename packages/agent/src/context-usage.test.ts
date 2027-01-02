/** 防止不完整 usage 把圆环压到输出 token 数，新轮首步估算覆盖仍适用的真值，以及步骤与收尾使用两套计量。 */
import { describe, expect, it } from 'vitest'
import { contextMessagesDigest, contextMeasurementTokens, estimateMessagesTokens, measureContext, measuredContextTokens, reuseContextMeasurement } from './context'
import type { Message } from '@earendil-works/pi-ai'
import { historyAssistant } from './model-messages'

describe('上下文测量有效性', () => {
  it('拒绝缺输入、缺输出、全零和负数，但兼容旧字段名', () => {
    for (const usage of [{ outputTokens: 100 }, {}, { inputTokens: 0, outputTokens: 0 },
      { inputTokens: -1, outputTokens: 3 }, { inputTokens: 100 }]) {
      expect(measuredContextTokens(usage)).toBeUndefined()
    }
    expect(measuredContextTokens({ promptTokens: 1000, completionTokens: 50 })).toBe(1050)
    expect(measuredContextTokens({ inputTokens: 1000, outputTokens: 50, totalTokens: 1 })).toBe(1050)
  })

  it('新轮只增加尾部估算，环境或前缀改变后不沿用旧测量', () => {
    const prefix: Message[] = [{ timestamp: 0, role: 'user', content: '任务' }, { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'完成'}] }]
    const next: Message[] = [...prefix, { timestamp: 0, role: 'user', content: '继续' }]
    const measurement = { environment: 'env', messages: contextMessagesDigest(prefix), usedTokens: 50000 }
    expect(reuseContextMeasurement(next, 'env', measurement)).toBe(50002)
    expect(reuseContextMeasurement(next, 'other', measurement)).toBeUndefined()
    expect(reuseContextMeasurement([{ timestamp: 0, role: 'user', content: '压缩摘要' }], 'env', measurement)).toBeUndefined()
  })
})

describe('统一上下文计量', () => {
  const messages: Message[] = [{ timestamp: 0, role: 'user', content: '任务' }]
  const tool: Message = { timestamp: 0, role: 'toolResult', toolCallId: 'a', toolName: 'read',
    isError: false, content: [{ type: 'text', text: '中'.repeat(4000) }] }

  it('完整单步 usage 加中文工具尾部，步骤判据和收尾快照使用相同结果', () => {
    const current = [...messages, tool]
    const measurement = { messages: current, usage: { inputTokens: 10000, outputTokens: 20 }, toolMessages: [tool] }
    const used = contextMeasurementTokens(measurement)
    expect(used).toBe(14020)
    expect(measureContext(current, { baseTokens: 100, measurement, piTokens: 11020, piMeasured: true })).toBe(used)
  })

  it('本地消息被改写后改用可信 Pi 投影，不复用旧单步的 usage', () => {
    const measurement = { messages, usage: { inputTokens: 10000, outputTokens: 20 }, toolMessages: [] }
    const edited: Message[] = [{ timestamp: 0, role: 'user', content: '新的任务' }]
    expect(measureContext(edited, { baseTokens: 100, measurement, piTokens: 500, piMeasured: true })).toBe(500)
    expect(measureContext(edited, { baseTokens: 100, measurement, piTokens: 500, piMeasured: false }))
      .toBe(100 + estimateMessagesTokens(edited))
  })

  it('缺失输入 usage 时只沿用匹配基线并估算新增尾部，不回落到输出 token 数', () => {
    const current = [...messages, tool]
    const measurement = { messages: current, usage: { outputTokens: 20 }, toolMessages: [tool] }
    expect(contextMeasurementTokens(measurement)).toBeUndefined()
    expect(measureContext(current, { baseTokens: 100, measurement, baseline: { messages, used: 20000 } })).toBe(24000)
  })

  it('首步沿用同环境的历史测量，换模型或编辑后重新估算', () => {
    const previous = { environment: 'env', messages: contextMessagesDigest(messages), usedTokens: 20000 }
    const next: Message[] = [...messages, { timestamp: 0, role: 'user', content: '继续' }]
    expect(measureContext(next, { baseTokens: 100, previous, environment: 'env' })).toBe(20002)
    expect(measureContext(next, { baseTokens: 100, previous, environment: 'changed' }))
      .toBe(100 + estimateMessagesTokens(next))
  })

  it('压缩改写前缀后不沿用旧基线，下一次使用压缩后的新基线', () => {
    const summary: Message[] = [{ timestamp: 0, role: 'user', content: '摘要' }]
    const used = measureContext(summary, { baseTokens: 100, baseline: { messages, used: 20000 } })
    expect(used).toBe(102)
    expect(measureContext([...summary, tool], { baseTokens: 100, baseline: { messages: summary, used } })).toBe(4102)
  })
})
