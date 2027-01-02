/** 防回归：队列项转成插话时必须先出队，避免收尾自动泵与插话重复发送。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  getConversation: vi.fn(),
  getConversationQueueState: vi.fn(),
  mutateConversationQueue: vi.fn(),
  emitServerEvent: vi.fn(),
  findActiveByConversation: vi.fn(),
  validateUploadFiles: vi.fn()
}))

vi.mock('@/lib/server/state', () => ({
  domain: {
    getConversation: mock.getConversation,
    getConversationQueueState: mock.getConversationQueueState,
    mutateConversationQueue: mock.mutateConversationQueue
  },
  emitServerEvent: mock.emitServerEvent
}))
vi.mock('@/lib/server/chat-run', () => ({
  findActiveByConversation: mock.findActiveByConversation
}))
vi.mock('@/lib/server/upload/index', () => ({
  validateUploadFiles: mock.validateUploadFiles
}))
vi.mock('@/app/api/_lib/auth', () => ({
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status }),
  parseJsonBody: async (request: Request) => request.json()
}))

import { DELETE, POST } from './route'
import type { QueuedMessage } from '@fizz/workspace/message-types'

const conversation = { id: 'conv-steer', backend: 'builtin' }
const queuedItem: QueuedMessage = { id: 'queue-1', text: '要转成插话', createdAt: 1, target: { backend: 'builtin', configId: 'config', modelId: 'model' }, reasoningEffort: 'high', files: [{ name: 'image.png', mediaType: 'image/png', url: '/api/uploads/image.png' }] }
const run = { steerInbox: [] as Array<{ id: string; role: string; parts: unknown[]; createdAt: number }>, steerQueueItems: new Map<string, QueuedMessage>() }

const request = (body: unknown) => new Request('http://localhost/api/chat/steer', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
})

beforeEach(() => {
  vi.resetAllMocks()
  run.steerInbox.length = 0
  run.steerQueueItems.clear()
  mock.getConversation.mockReturnValue(conversation)
  mock.getConversationQueueState.mockReturnValue({ items: [queuedItem], paused: false, pausedReason: null })
  mock.mutateConversationQueue.mockImplementation(() => {
    // Queue removal must complete before the incoming steer becomes visible to turn settlement.
    expect(run.steerInbox).toHaveLength(0)
  })
  mock.findActiveByConversation.mockReturnValue(run)
  mock.validateUploadFiles.mockReturnValue(null)
})

describe('取消插话退回队列', () => {
  async function interject() {
    await POST(request({ conversationId: conversation.id, text: queuedItem.text, queuedMessageId: queuedItem.id }))
    mock.mutateConversationQueue.mockClear()
    mock.mutateConversationQueue.mockImplementation(() => undefined)
    return run.steerInbox[0].id
  }
  const cancel = (id: string) => DELETE(new Request(`http://localhost/api/chat/steer?conversationId=${conversation.id}&messageId=${id}&requeue=1`, { method: 'DELETE' }))

  it('服务端同步退箱并恢复原始队列 id/目标，不中断当前轮次', async () => {
    const id = await interject()
    const response = await cancel(id)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, removed: true, queuedMessage: queuedItem })
    expect(mock.mutateConversationQueue).toHaveBeenCalledWith(conversation.id, [{ type: 'enqueue', item: queuedItem }])
    expect(run.steerInbox).toEqual([])
    expect(run.steerQueueItems.has(id)).toBe(false)
    expect(mock.emitServerEvent).toHaveBeenCalledWith({ type: 'conversation:queue-changed', conversationId: conversation.id })
    expect(await (await cancel(id)).json()).toEqual({ ok: true, removed: false })
    expect(mock.mutateConversationQueue).toHaveBeenCalledTimes(1)
  })
  it('已生效的插话不能复活或重复入队；重试取消也不重复', async () => {
    const id = await interject()
    run.steerInbox.length = 0
    expect(await (await cancel(id)).json()).toEqual({ ok: true, removed: false })
    expect(mock.mutateConversationQueue).not.toHaveBeenCalled()
  })
  it('恢复队列失败时保留插话，不谎称已取消', async () => {
    const id = await interject()
    mock.mutateConversationQueue.mockImplementation(() => { throw new Error('保存失败') })
    expect((await cancel(id)).status).toBe(500)
    expect(run.steerInbox[0].id).toBe(id)
  })
  it('直接插入的消息也能退回队列，保留附件，不依赖原队列条目', async () => {
    await POST(request({ conversationId: conversation.id, text: '临时补充', files: queuedItem.files }))
    mock.mutateConversationQueue.mockImplementation(() => undefined)
    const id = run.steerInbox[0].id
    const response = await cancel(id)
    expect(await response.json()).toMatchObject({ ok: true, removed: true, queuedMessage: { text: '临时补充', files: queuedItem.files } })
    expect(run.steerInbox).toHaveLength(0)
  })
})

describe('POST /api/chat/steer', () => {
  it('removes the queued item before accepting its steer message', async () => {
    const response = await POST(request({
      conversationId: conversation.id,
      text: queuedItem.text,
      queuedMessageId: queuedItem.id
    }))

    expect(response.status).toBe(200)
    expect(mock.mutateConversationQueue).toHaveBeenCalledWith(conversation.id, [
      { type: 'remove', id: queuedItem.id }
    ])
    expect(mock.emitServerEvent).toHaveBeenCalledWith({
      type: 'conversation:queue-changed', conversationId: conversation.id
    })
    expect(run.steerInbox).toHaveLength(1)
  })

  it('rejects a stale queued item instead of steering a message the server may already have dispatched', async () => {
    mock.getConversationQueueState.mockReturnValue({ items: [], paused: false, pausedReason: null })

    const response = await POST(request({
      conversationId: conversation.id,
      text: queuedItem.text,
      queuedMessageId: queuedItem.id
    }))

    expect(response.status).toBe(409)
    expect(mock.mutateConversationQueue).not.toHaveBeenCalled()
    expect(run.steerInbox).toHaveLength(0)
  })
})
