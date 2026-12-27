/**
 * 防回归：摘要只覆盖早期 head，落盘后不能把未摘要的 tail、当前用户要求与工具结果一起丢掉。
 * 半份摘要、旧版无边界摘要、找不到边界的摘要都不能截断历史。
 */
import { describe, expect, it } from 'vitest'
import { toModelMessages } from './model-messages'
import type { AgentMessagePart } from './model-messages'

const user = (id: string, text: string) => ({
  id, role: 'user' as const, parts: [{ type: 'text' as const, text }]
})
const assistant = (id: string, parts: AgentMessagePart[]) => ({ id, role: 'assistant' as const, parts })
type SummaryPart = Extract<AgentMessagePart, { type: 'compaction-summary' }>
const summary = (text: string, retainedFrom: string): SummaryPart => ({
  type: 'compaction-summary', text, after: 100, retainedFrom
})
const toolCall = (id: string, output: string): AgentMessagePart => ({
  type: 'tool-call', toolCallId: id, toolName: 'read', input: {}, output
})

/**
 * 防回归（轮内压缩）：摘要除了 `retainedFrom` 之前的历史，还覆盖了那一轮里到 `compactedThrough`
 * 为止的过程。重建时不丢这一段的话，刷新后上下文又涨回压缩前，「压缩后还占用非常多」。
 */
describe('轮内压缩按锚点丢掉已被摘要覆盖的过程', () => {
  it('锚点之前的过程不回传；用户原话、摘要与锚点之后的过程都在', async () => {
    const messages = await toModelMessages([
      user('u1', '早期任务'),
      user('u2', '当前任务'),
      assistant('a2', [
        toolCall('t1', '第一步结果'),
        toolCall('t2', '第二步结果'),
        { ...summary('早期摘要', 'u2'), compactedThrough: 't2' },
        toolCall('t3', '第三步结果')
      ])
    ])
    const text = JSON.stringify(messages)
    expect(text).not.toContain('早期任务')
    expect(text).not.toContain('第一步结果')
    expect(text).not.toContain('第二步结果')
    expect(text).toContain('早期摘要')
    expect(text).toContain('当前任务')
    expect(text).toContain('第三步结果')
    expect(messages[0]?.content).toContain('早期摘要')
  })

  it('手动压缩把摘要落成单独一条消息时，锚点作用在它之前那一轮上', async () => {
    const messages = await toModelMessages([
      user('u1', '早期任务'),
      assistant('a1', [toolCall('t0', '更早的结果')]),
      user('u2', '当前任务'),
      assistant('a2', [toolCall('t2', '已摘要的结果'), toolCall('t3', '保留的结果')]),
      assistant('compact', [{ ...summary('摘要', 'u2'), compactedThrough: 't2' }])
    ])
    const text = JSON.stringify(messages)
    expect(text).not.toContain('早期任务')
    expect(text).not.toContain('已摘要的结果')
    expect(text).toContain('当前任务')
    expect(text).toContain('保留的结果')
  })

  it('锚点找不到（消息被编辑过）→ 那一轮整段保留，不丢没被摘要的内容', async () => {
    const messages = await toModelMessages([
      user('u1', '早期任务'),
      user('u2', '当前任务'),
      assistant('a2', [toolCall('t1', '没被摘要的结果'), { ...summary('摘要', 'u2'), compactedThrough: 'missing' }])
    ])
    const text = JSON.stringify(messages)
    expect(text).toContain('没被摘要的结果')
    expect(text).toContain('当前任务')
  })
})

describe('压缩锚点以实际保留边界重建历史', () => {
  it('手动压缩后保留未摘要的最近用户消息和助手回复', async () => {
    const messages = await toModelMessages([
      user('u1', '早期任务'),
      assistant('a1', [{ type: 'text', text: '早期回复' }]),
      user('u2', '最新约束必须保留'),
      assistant('a2', [{ type: 'text', text: '最近回复' }]),
      assistant('compact', [summary('早期摘要', 'u2')]),
      user('u3', '继续')
    ])
    const text = JSON.stringify(messages)
    expect(text).not.toContain('早期任务')
    expect(text).not.toContain('早期回复')
    expect(text).toContain('最新约束必须保留')
    expect(text).toContain('最近回复')
    expect(text).toContain('继续')
    expect(messages[0]?.content).toContain('早期摘要')
  })

  it('轮中压缩保留锚点前未摘要的工具过程，调用与结果仍配对', async () => {
    const messages = await toModelMessages([
      user('u1', '早期任务'),
      user('u2', '当前任务'),
      assistant('a2', [
        { type: 'tool-call', toolCallId: 't', toolName: 'read', input: {}, output: '文件内容' },
        summary('早期摘要', 'u2'),
        { type: 'text', text: '接着完成' }
      ])
    ])
    expect(messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'toolResult', 'assistant'])
    expect(JSON.stringify(messages)).toContain('文件内容')
    expect(JSON.stringify(messages)).toContain('当前任务')
  })

  it('多个锚点只采用最后一个成功且边界有效的摘要', async () => {
    const messages = await toModelMessages([
      user('u1', '早期任务'), user('u2', '中期任务'),
      assistant('a2', [summary('第一份摘要', 'u2')]),
      user('u3', '最近任务'),
      assistant('a3', [summary('第二份摘要', 'u3')]),
      assistant('failed', [{ type: 'compaction-summary', text: '半份摘要' }])
    ])
    const text = JSON.stringify(messages)
    expect(text).not.toContain('早期任务')
    expect(text).not.toContain('中期任务')
    expect(text).not.toContain('第一份摘要')
    expect(text).not.toContain('半份摘要')
    expect(text).toContain('第二份摘要')
    expect(text).toContain('最近任务')
  })

  it.each([
    { type: 'compaction-summary' as const, text: '失败的部分输出' },
    { type: 'compaction-summary' as const, text: '旧版摘要', after: 10 },
    summary('边界已被裁掉', 'missing')
  ])('不可靠摘要不能截断原始历史：$text', async (part) => {
    const messages = await toModelMessages([
      user('u1', '必须保留原始任务'), assistant('a1', [part])
    ])
    expect(messages).toEqual([{ timestamp: 0, role: 'user', content: '必须保留原始任务' }])
  })
})
