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

import { POST } from './route'

const conversation = { id: 'conv-steer', backend: 'builtin' }
const queuedItem = { id: 'queue-1', text: '要转成插话', createdAt: 1 }
const run = { steerInbox: [] as Array<{ id: string; role: string; parts: unknown[]; createdAt: number }> }

const request = (body: unknown) => new Request('http://localhost/api/chat/steer', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body)
})

beforeEach(() => {
  vi.resetAllMocks()
  run.steerInbox.length = 0
  mock.getConversation.mockReturnValue(conversation)
  mock.getConversationQueueState.mockReturnValue({ items: [queuedItem], paused: false, pausedReason: null })
  mock.mutateConversationQueue.mockImplementation(() => {
    // Queue removal must complete before the incoming steer becomes visible to turn settlement.
    expect(run.steerInbox).toHaveLength(0)
  })
  mock.findActiveByConversation.mockReturnValue(run)
  mock.validateUploadFiles.mockReturnValue(null)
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
