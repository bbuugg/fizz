/** 防止插话前后串签名、重复恢复扩展日志，以及并行工具被拆成多个原生步骤。 */
import { it, expect } from 'vitest'
import { PI_TURN_STATE, type AgentChatMessage } from '@fizz/contracts/types'
import { attachPiSlices } from './pi-turn-state'
import { toModelMessageGroups } from './model-messages'

it('keeps a text step before an empty trailing slice and ignores corrupt state', () => {
  const messages: AgentChatMessage[] = [
    { id: 'a', role: 'assistant', createdAt: 1, parts: [{ type: 'text', text: 'first' }] },
    { id: 'b', role: 'assistant', createdAt: 2, parts: [] }
  ]
  attachPiSlices(messages, '{')
  expect(messages[0]![PI_TURN_STATE]).toBeUndefined()
  const step = { content: [{ type: 'text', text: 'first' }] }
  attachPiSlices(messages, JSON.stringify({ steps: [step], custom: [] }))
  expect(JSON.parse(messages[0]![PI_TURN_STATE]!).steps).toEqual([step])
  expect(JSON.parse(messages[1]![PI_TURN_STATE]!).steps).toEqual([])
})

it('keeps each native batch with its assistant slice and restores its results together', async () => {
  const messages: AgentChatMessage[] = [
    { id: 'a', role: 'assistant', createdAt: 1, parts: ['x', 'y'].map(toolCallId => ({
      type: 'tool-call', toolName: 'read', input: {}, output: 'ok', toolCallId
    })) },
    { id: 'b', role: 'user', createdAt: 2, parts: [{ type: 'text', text: 'steer' }] },
    { id: 'c', role: 'assistant', createdAt: 3, parts: [{ type: 'text', text: 'done' }] }
  ]
  const batch = { content: ['x', 'y'].map(id => ({ type: 'toolCall', id })) }
  const final = { content: [{ type: 'text', text: 'done' }] }
  attachPiSlices(messages, JSON.stringify({ steps: [batch, final], custom: ['once'] }))
  expect(JSON.parse(messages[0]![PI_TURN_STATE]!)).toMatchObject({ steps: [batch], custom: [] })
  expect(messages[1]![PI_TURN_STATE]).toBeUndefined()
  expect(JSON.parse(messages[2]![PI_TURN_STATE]!)).toMatchObject({ steps: [final], custom: ['once'] })
  const [group] = await toModelMessageGroups(messages)
  expect(group.map(m => m.role)).toEqual(['assistant', 'toolResult', 'toolResult'])
  expect(group[0]!.content).toHaveLength(2)
  expect(group[1]!.content).toHaveLength(1)
  expect(group[2]!.content).toHaveLength(1)
})
