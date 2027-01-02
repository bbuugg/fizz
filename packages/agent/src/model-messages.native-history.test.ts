/** 防回归：原生记录按永久 ID 绑定，重复正文不串签名，工具批次原样续聊，截断后不复活。 */
import { it, expect } from 'vitest'
import { NATIVE_HISTORY, type NativeHistory } from '@fizz/workspace/native-history'
import { createInlineBudget, historyAssistant, toModelMessageGroups } from './model-messages'

it('replays native parallel calls and actual results, not edited display text or display output', async () => {
  const batch = historyAssistant(['x', 'y'].map(id => ({ type: 'toolCall' as const, id, name: 'read', arguments: {} })))
  const native: NativeHistory = { session: 's', custom: [], messages: [
    { id: 'batch', message: batch },
    ...['x', 'y'].map(id => ({ id, message: { role: 'toolResult', timestamp: 1, toolCallId: id, toolName: 'read', isError: false,
      content: [{ type: 'text', text: `native-${id}` }] } }))
  ] }
  const [group] = await toModelMessageGroups([{ id: 'a', role: 'assistant', [NATIVE_HISTORY]: native,
    parts: [{ type: 'text', text: 'view-only annotation' }] }])
  expect(group!.map(m => m.role)).toEqual(['assistant', 'toolResult', 'toolResult'])
  expect(group![0]!.content).toHaveLength(2)
  expect(group![1]!.content).toEqual([{ type: 'text', text: 'native-x' }])
  expect(JSON.stringify(group)).not.toContain('view-only')
})

it('drops orphan results and fills interrupted native calls without replaying tools', async () => {
  const native: NativeHistory = { session: 's', custom: [], messages: [
    { id: 'orphan', message: { role: 'toolResult', timestamp: 1, toolCallId: 'gone', toolName: 'read', isError: false, content: [] } },
    { id: 'call', message: historyAssistant([{ type: 'toolCall', id: 'pending', name: 'read', arguments: {} }]) }
  ] }
  const [group] = await toModelMessageGroups([{ role: 'assistant', parts: [], [NATIVE_HISTORY]: native }])
  expect(group).toHaveLength(2)
  expect(group![1]).toMatchObject({ role: 'toolResult', toolCallId: 'pending', isError: true })
})


it('gives recent native images budget priority and never reloads native attachments', async () => {
  const messages = ['old', 'new'].map(id => ({ id, role: 'user' as const, parts: [], [NATIVE_HISTORY]: {
    session: 's', custom: [], messages: [{ id, message: { role: 'user', timestamp: 1,
      content: [{ type: 'image', mimeType: 'image/png', data: 'YWJj' }] } }]
  } }))
  const budget = createInlineBudget(3)
  const groups = await toModelMessageGroups(messages, { inlineBudget: budget })
  expect(groups[0]![0]!.content).toEqual([{ type: 'text', text: expect.stringContaining('Image omitted') }])
  expect(groups[1]![0]!.content).toEqual([{ type: 'image', mimeType: 'image/png', data: 'YWJj' }])
  expect(budget.remainingBytes).toBe(0)
  const disabled = await toModelMessageGroups(messages, { allowImages: false })
  expect(JSON.stringify(disabled)).not.toContain('YWJj')
  expect(messages[1]![NATIVE_HISTORY].messages[0]!.message.content[0]!.data).toBe('YWJj')
})

it('replays only the native tail covered by a durable within-turn compaction anchor', async () => {
  const native: NativeHistory = { session: 's', custom: [], messages: [
    { id: 'call', message: historyAssistant([{ type: 'text', text: 'old-process' }, { type: 'toolCall', id: 'cut', name: 'read', arguments: {} }]) },
    { id: 'result', message: { role: 'toolResult', timestamp: 1, toolCallId: 'cut', toolName: 'read', isError: false, content: [] } },
    { id: 'tail', message: historyAssistant([{ type: 'text', text: 'kept-tail' }]) }
  ] }
  const groups = await toModelMessageGroups([
    { id: 'u', role: 'user', parts: [{ type: 'text', text: 'task' }] },
    { id: 'a', role: 'assistant', [NATIVE_HISTORY]: native, parts: [{ type: 'compaction-summary', text: 'summary', after: 1, retainedFrom: 'u', compactedThrough: 'cut' }] }
  ])
  expect(JSON.stringify(groups)).not.toContain('old-process')
  expect(groups[1]).toHaveLength(1)
  expect(groups[1]![0]!.content).toEqual([{ type: 'text', text: 'kept-tail' }])
})
