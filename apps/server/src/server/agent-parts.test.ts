/**
 * `foldEventIntoParts` 对**多模态输出**（`file-part`）的折叠。
 *
 * 这是服务端的落盘形状（ACP 快照也走它）。防的回归：agent 回传的图片只在 SSE 上
 * 闪一下、进了快照就没了 —— 表现为「对话时能看到图，切走再切回来图消失」。
 * 另外钉住「图片是位置性的，文本不能跨过它合并」这条（与 `appendPartDelta` 同一口径）。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import { foldEventIntoParts } from './agent-parts'

it('快照只回填同 id 调用，孤儿结果不生成残卡或重试断点', () => {
  const parts: AgentMessagePart[] = []
  const result = { type: 'tool-result' as const, toolCallId: 'a', toolName: 'read', output: 'ok' }
  foldEventIntoParts(parts, result)
  expect(parts).toEqual([])
  foldEventIntoParts(parts, { type: 'tool-call', toolCallId: 'a', toolName: 'read', input: {} })
  foldEventIntoParts(parts, result)
  expect(parts).toEqual([{ type: 'tool-call', toolCallId: 'a', toolName: 'read', input: {}, output: 'ok' }])
})

const imageEvent = {
  type: 'file-part' as const,
  url: 'data:image/png;base64,AAAA',
  mediaType: 'image/png',
  name: 'image.png',
}

describe('foldEventIntoParts：agent 回传图片', () => {
  it('persists adapter identity and ACP tool metadata across incremental updates', () => {
    const parts: AgentMessagePart[] = []
    foldEventIntoParts(parts, {
      type: 'tool-call', toolCallId: 'acp-call', toolName: 'Edit', input: { file_path: 'a.ts' },
      toolAdapterId: 'acp:agent-1', toolAdapterProfile: 'claude_code', acpKind: 'edit', title: 'a.ts'
    })
    foldEventIntoParts(parts, {
      type: 'tool-call', toolCallId: 'acp-call', toolName: 'Edit', input: { new_string: 'next' },
      acpContent: [{ type: 'diff', path: 'a.ts', oldText: 'old', newText: 'next' }]
    })
    expect(parts[0]).toMatchObject({
      type: 'tool-call', toolAdapterId: 'acp:agent-1', toolAdapterProfile: 'claude_code',
      acpKind: 'edit', title: 'a.ts',
      input: { file_path: 'a.ts', new_string: 'next' },
      acpContent: [{ type: 'diff', path: 'a.ts', oldText: 'old', newText: 'next' }]
    })
  })

  it('完成帧只带结果文本时保留已收到的 diff（CodeBuddy 的 Edit / Write）', () => {
    const parts: AgentMessagePart[] = []
    foldEventIntoParts(parts, {
      type: 'tool-call', toolCallId: 'acp-call', toolName: 'Edit', input: { file_path: 'a.ts' },
      toolAdapterId: 'acp:agent-1', toolAdapterProfile: 'code_buddy', acpKind: 'edit',
      acpContent: [{ type: 'diff', path: 'a.ts', oldText: 'old', newText: 'next' }]
    })
    foldEventIntoParts(parts, {
      type: 'tool-call', toolCallId: 'acp-call', toolName: 'Edit', input: {},
      acpContent: [{ type: 'content', content: { type: 'text', text: 'File updated' } }]
    })
    expect(parts[0]).toMatchObject({
      acpContent: [
        { type: 'diff', path: 'a.ts', oldText: 'old', newText: 'next' },
        { type: 'content', content: { type: 'text', text: 'File updated' } }
      ]
    })
  })

  it.each([false, true])('重试 resume=%s 不丢失已经成功的压缩锚点', (resume) => {
    const summary: AgentMessagePart = {
      type: 'compaction-summary', text: '完整摘要', after: 10, retainedFrom: 'u2'
    }
    const tool: AgentMessagePart = {
      type: 'tool-call', toolCallId: 't', toolName: 'read', input: {}, output: 'ok'
    }
    const parts: AgentMessagePart[] = [tool, summary, { type: 'text', text: '半截正文' }]
    foldEventIntoParts(parts, { type: 'retry', attempt: 1, maxRetries: 1, message: 'network', resume })
    expect(parts).toEqual(resume ? [tool, summary] : [summary])
  })
  it('file-part 折成 file part（与用户附件同形）', () => {
    const parts: AgentMessagePart[] = []
    foldEventIntoParts(parts, imageEvent)
    expect(parts).toEqual([
      { type: 'file', name: 'image.png', mediaType: 'image/png', url: 'data:image/png;base64,AAAA' },
    ])
  })

  it('图片之后的文本另起一段，图片位置不被前移', () => {
    const parts: AgentMessagePart[] = []
    foldEventIntoParts(parts, { type: 'text-delta', delta: '截图：' })
    foldEventIntoParts(parts, imageEvent)
    foldEventIntoParts(parts, { type: 'text-delta', delta: '看到了' })
    expect(parts.map((part) => part.type)).toEqual(['text', 'file', 'text'])
    expect(parts[0]).toMatchObject({ type: 'text', text: '截图：' })
  })
})


describe('foldEventIntoParts：子智能体转后台', () => {
  it('subagent-end background 把 taskId 记到 delegation.backgroundTaskId', () => {
    const parts: AgentMessagePart[] = [
      { type: 'tool-call', toolCallId: 'parent-1', toolName: 'agent-explorer', input: {} }
    ]
    foldEventIntoParts(parts, {
      type: 'subagent-start',
      toolCallId: 'parent-1',
      subagentId: 'explorer',
      name: '侦察',
      task: '找入口'
    })
    foldEventIntoParts(parts, {
      type: 'subagent-end',
      toolCallId: 'parent-1',
      status: 'background',
      taskId: 'task-9'
    })
    const call = parts[0]
    expect(call?.type).toBe('tool-call')
    if (call?.type === 'tool-call') {
      expect(call.delegation?.status).toBe('background')
      expect(call.delegation?.backgroundTaskId).toBe('task-9')
    }
  })
})

// 防回归：Pi 重试只撤销失败的单次请求，不得吞掉已完成的纯文本步骤或插话分段。
it('原生重试回滚到本次请求前，保留此前文本、工具和插话现场', () => {
  let parts: AgentMessagePart[] = [{ type: 'text', text: '已完成的分析' },
    { type: 'tool-call', toolCallId: 'done', toolName: 'read', input: {}, output: 'ok' }]
  const emit = (event: import('@fizz/agent/types').AgentStreamEvent) => {
    foldEventIntoParts(parts, event)
  }
  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '失败输出' })
  emit({ type: 'tool-call-delta', toolCallId: 'pending', toolName: 'write', inputTextDelta: '{' })
  emit({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  expect(parts).toEqual([{ type: 'text', text: '已完成的分析' },
    { type: 'tool-call', toolCallId: 'done', toolName: 'read', input: {}, output: 'ok' }])
  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '成功的新回复' })
  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '再次失败' })
  emit({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  expect(parts.at(-1)).toEqual({ type: 'text', text: '成功的新回复' })
})

// 防回归：错误只下发 SSE 事件（前端 toast），不再落成 `⚠️ ` 文本 part 进入历史/模型上下文。
it('error 事件不写入消息 parts', () => {
  const parts: AgentMessagePart[] = [{ type: 'text', text: '已生成' }]
  foldEventIntoParts(parts, { type: 'error', message: '未能压缩上下文，已保留原始历史。' })
  expect(parts).toEqual([{ type: 'text', text: '已生成' }])
})


// 防回归：子智能体内部的请求重试只回滚它自己的过程输出，不能动父消息或其它派活卡。
it('subagent-event 嵌套 request-start / retry 只回滚该子智能体的过程输出', () => {
  const parts: AgentMessagePart[] = [{ type: 'text', text: '父正文' }]
  foldEventIntoParts(parts, { type: 'tool-call', toolCallId: 'parent-1', toolName: 'agent-explorer', input: {} })
  foldEventIntoParts(parts, {
    type: 'subagent-start', toolCallId: 'parent-1', subagentId: 'explorer', task: '找入口'
  })
  const sub = (event: Extract<import('@fizz/agent/types').AgentStreamEvent, { type: 'subagent-event' }>['event']) =>
    foldEventIntoParts(parts, { type: 'subagent-event', toolCallId: 'parent-1', event })
  sub({ type: 'text-delta', delta: '已完成的步骤' })
  sub({ type: 'request-start' })
  sub({ type: 'text-delta', delta: '失败尝试的半截' })
  sub({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  expect(parts[0]).toEqual({ type: 'text', text: '父正文' })
  const card = parts[1]
  expect(card?.type).toBe('tool-call')
  if (card?.type === 'tool-call') {
    expect(card.delegation?.parts).toEqual([{ type: 'text', text: '已完成的步骤' }])
  }
})
