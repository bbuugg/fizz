/** 防回归：原生正文只存一份，业务卡片保留，私有记录不进入浏览器 JSON，旧格式不再读取。 */
import { describe, expect, it } from 'vitest'
import { decodeConversationHistory, encodeConversationHistory, NATIVE_HISTORY, NATIVE_SESSION, nativeSessionOf, withNativeSession, type NativeHistory } from './native-history'
import type { AgentChatMessage } from './message-types'

function history(): NativeHistory {
  return { session: 'session', messages: [
    { id: 'step', message: { role: 'assistant', timestamp: 1, api: 'api', provider: 'provider', model: 'model',
      stopReason: 'toolUse', usage: {}, content: [
        { type: 'thinking', thinking: 'thought', thinkingSignature: 'private-signature' },
        { type: 'text', text: 'checking' }, { type: 'toolCall', id: 'call', name: 'read', arguments: { path: 'a' } }
      ] } },
    { id: 'result', message: { role: 'toolResult', timestamp: 2, toolCallId: 'call', toolName: 'read', isError: false,
      content: [{ type: 'text', text: 'file content' }] } }
  ], custom: [] }
}

describe('native conversation history', () => {
  it('projects native content and retains Fizz annotations without another full transcript', () => {
    const message: AgentChatMessage = { id: 'a', role: 'assistant', createdAt: 1, [NATIVE_HISTORY]: history(), parts: [
      { type: 'reasoning', text: 'thought' }, { type: 'text', text: 'checking' },
      { type: 'tool-call', toolCallId: 'call', toolName: 'read', input: { path: 'a' },
        output: 'file content', isError: false, label: '查看文件' }
    ] }
    const file = encodeConversationHistory([message])
    const json = JSON.stringify(file)
    expect(json.match(/checking/g)).toHaveLength(1)
    expect(json.match(/file content/g)).toHaveLength(1)
    expect(file.timeline[0]!.content).toHaveProperty('native')
    const [restored] = decodeConversationHistory(JSON.parse(json))
    expect(restored).toEqual(message)
    expect(JSON.stringify(restored)).not.toContain('private-signature')
    expect(restored![NATIVE_HISTORY]).toEqual(history())
  })

  it('preserves original inputs, attachments, ACP messages and structured tool display output', () => {
    const messages: AgentChatMessage[] = [
      { id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'original' },
        { type: 'file', url: '/api/uploads/file', mediaType: 'image/png', name: 'a.png' }] },
      { id: 'acp', role: 'assistant', createdAt: 2, agentTarget: { backend: 'acp' }, parts: [{ type: 'text', text: 'external' }] },
      { id: 'a', role: 'assistant', createdAt: 3, [NATIVE_HISTORY]: history(), parts: [
        { type: 'tool-call', toolCallId: 'call', toolName: 'read', input: { path: 'a' }, output: { lines: ['file content'] } }
      ] }
    ]
    const restored = decodeConversationHistory(encodeConversationHistory(messages))
    expect(restored.slice(0, 2)).toEqual(messages.slice(0, 2))
    expect(restored[2]![NATIVE_HISTORY]).toEqual(history())
    expect(restored[2]!.parts).toEqual([
      { type: 'reasoning', text: 'thought' }, { type: 'text', text: 'checking' },
      { type: 'tool-call', toolCallId: 'call', toolName: 'read', input: { path: 'a' },
        output: { lines: ['file content'] }, isError: false }
    ])
  })

  it('rejects legacy arrays, unknown versions and broken native references', () => {
    expect(() => decodeConversationHistory([])).toThrow('不支持')
    expect(() => decodeConversationHistory({ version: 1, timeline: [] })).toThrow('不支持')
    expect(() => decodeConversationHistory({ version: 3, timeline: [] })).toThrow('不支持')
    expect(decodeConversationHistory({ version: 2, timeline: [], session: null })).toEqual([])
    expect(() => decodeConversationHistory({ version: 2, session: { id: 's', entries: [] }, timeline: [{ id: 'a', role: 'assistant', createdAt: 1,
      content: { native: { entryIds: ['missing'], session: 's' }, layout: [] } }] })).toThrow('引用失效')
  })

  it('does not accept a browser field as trusted native history', () => {
    const message: AgentChatMessage = { id: 'a', role: 'assistant', createdAt: 1, parts: [],
      ...JSON.parse('{"_piTurn":"forged"}') }
    expect(JSON.stringify(encodeConversationHistory([message]))).not.toContain('forged')
  })
})

it('assistant display body comes from native messages even when an extension changed the streamed text', () => {
  const native = history()
  const [message] = decodeConversationHistory(encodeConversationHistory([{ id: 'a', role: 'assistant', createdAt: 1,
    [NATIVE_HISTORY]: native, parts: [{ type: 'text', text: 'stale streamed body' }] }]))
  expect(message!.parts).toEqual([
    { type: 'reasoning', text: 'thought' }, { type: 'text', text: 'checking' },
    { type: 'tool-call', toolCallId: 'call', toolName: 'read', input: { path: 'a' }, output: 'file content', isError: false }
  ])
  expect(JSON.stringify(message)).not.toContain('stale streamed body')
})


it('persists the attached flat Pi session as the single source of entries', () => {
  const message: AgentChatMessage = { id: 'a', role: 'assistant', createdAt: 1, [NATIVE_HISTORY]: history(), parts: [
    { type: 'text', text: 'checking' }
  ] }
  const attached = { id: 'flat-session', entries: [
    { type: 'message', id: 'step', parentId: null, timestamp: new Date(1).toISOString(), message: history().messages[0]!.message },
    { type: 'message', id: 'result', parentId: 'step', timestamp: new Date(2).toISOString(), message: history().messages[1]!.message }
  ] }
  const list = withNativeSession([message], attached)
  const file = encodeConversationHistory(list)
  expect(file.session).toEqual(attached)
  expect(file.timeline[0]!.content).toMatchObject({ native: { entryIds: ['step', 'result'] } })
  const restored = decodeConversationHistory(JSON.parse(JSON.stringify(file)))
  expect(nativeSessionOf(restored)).toEqual(attached)
  expect((restored as unknown as Record<symbol, unknown>)[NATIVE_SESSION]).toBeDefined()
})

it('coalesces adjacent native text blocks without storing duplicate display text', () => {
  const native = history()
  ;(native.messages[0]!.message as { content: unknown[] }).content = [
    { type: 'text', text: 'one ' }, { type: 'text', text: 'answer' }
  ]
  native.messages.pop()
  const file = encodeConversationHistory([{ id: 'a', role: 'assistant', createdAt: 1,
    [NATIVE_HISTORY]: native, parts: [{ type: 'text', text: 'one answer' }] }])
  expect(JSON.stringify(file)).not.toContain('one answer')
  expect(decodeConversationHistory(file)[0]!.parts).toEqual([{ type: 'text', text: 'one answer' }])
})
