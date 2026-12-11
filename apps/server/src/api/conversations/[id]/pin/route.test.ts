/** 防回归：置顶只写 `pinnedAt`（不清数据、不碰运行态），坏 body 不得写入。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  setConversationPinned: vi.fn(),
  listConversations: vi.fn(() => [{ id: 'conv-1' }])
}))
vi.mock('@/lib/server/state', () => ({ domain: mock }))
vi.mock('@/app/api/_lib/auth', () => ({
  // 只替掉外壳依赖：body 解析仍按真实语义（坏 JSON → null，由路由自己校验形状）
  parseJsonBody: async (request: Request) => {
    try {
      return JSON.parse(await request.text())
    } catch {
      return null
    }
  },
  describeError: () => ({ status: 404, message: '会话不存在' }),
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status })
}))
import { PATCH } from './route'

const params = { params: Promise.resolve({ id: 'conv-1' }) }
function request(body?: string) {
  return new Request('http://localhost/api/conversations/conv-1/pin', { method: 'PATCH', body })
}
beforeEach(() => { vi.clearAllMocks() })

describe('PATCH /api/conversations/:id/pin', () => {
  it.each([true, false])('pinned=%s 透传到领域方法，并回整份会话清单', async (pinned) => {
    const response = await PATCH(request(JSON.stringify({ pinned })), params)
    expect(response.status).toBe(200)
    expect(mock.setConversationPinned).toHaveBeenCalledWith('conv-1', pinned)
    expect(await response.json()).toEqual([{ id: 'conv-1' }])
  })

  it.each(['{bad', 'null', '[]', '{"pinned":"true"}', '{}'])(
    '拒绝坏 body %s，不写入',
    async (body) => {
      expect((await PATCH(request(body), params)).status).toBe(400)
      expect(mock.setConversationPinned).not.toHaveBeenCalled()
    }
  )
})
