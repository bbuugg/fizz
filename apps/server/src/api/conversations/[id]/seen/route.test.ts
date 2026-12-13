/** 防回归：已读确认必须透传看到的轮次；旧客户端无 body 仍兼容，坏 body 不得误清红点。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  markConversationSeen: vi.fn(),
  listConversations: vi.fn(() => [{ id: 'conv-1' }])
}))
vi.mock('@/lib/server/state', () => ({ domain: mock }))
vi.mock('@/app/api/_lib/auth', () => ({
  describeError: () => ({ status: 404, message: '会话不存在' }),
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status })
}))
import { POST } from './route'

const params = { params: Promise.resolve({ id: 'conv-1' }) }
function request(body?: string) {
  return new Request('http://localhost/api/conversations/conv-1/seen', { method: 'POST', body })
}
beforeEach(() => { vi.clearAllMocks() })

describe('POST /api/conversations/:id/seen', () => {
  it.each(['run-1', null])('带轮次标记 %s 确认已读', async (unseenRunId) => {
    const response = await POST(request(JSON.stringify({ unseenRunId })), params)
    expect(response.status).toBe(200)
    expect(mock.markConversationSeen).toHaveBeenCalledWith('conv-1', unseenRunId)
    expect(await response.json()).toEqual([{ id: 'conv-1' }])
  })

  it('兼容旧客户端无 body 的已读确认', async () => {
    expect((await POST(request(), params)).status).toBe(200)
    expect(mock.markConversationSeen).toHaveBeenCalledWith('conv-1', undefined)
  })

  it.each(['{bad', 'null', '[]', '{"unseenRunId":7}'])('拒绝坏 body %s，不写入', async (body) => {
    expect((await POST(request(body), params)).status).toBe(400)
    expect(mock.markConversationSeen).not.toHaveBeenCalled()
  })
})
