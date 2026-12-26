/** 防止 ACP 历史转换时把已完成的调用变成悬空调用。 */
import { expect, it } from 'vitest'
import { toBuiltinHistory } from './acp-convert'

it('保留结果和错误标记，去掉 ACP 展示字段', () => {
  const call = { type: 'tool-call' as const, toolCallId: 'a', toolName: 'read', input: {}, output: 'failed', isError: true }
  const messages = toBuiltinHistory([{ id: 'm', role: 'assistant', createdAt: 1, parts: [{ ...call, title: 'Read' }] }])
  expect(messages[0]?.parts).toEqual([call])
})
