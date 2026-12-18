/** 防回归：只允许分开设置内置和 ACP 授权，禁止借设置接口选择历史来源。 */
import { describe, expect, it, vi } from 'vitest'
import { GET, PATCH } from './route'

const domain = vi.hoisted(() => ({
  getHistoryMcp: () => ({ builtin: true, acp: false }),
  saveHistoryMcp: vi.fn((patch: object) => ({ builtin: true, acp: false, ...patch }))
}))
vi.mock('@/lib/server/state', () => ({ domain }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status })
}))
const save = (body: unknown) => PATCH(new Request('http://localhost/api/mcp/history', {
  method: 'PATCH', body: JSON.stringify(body)
}))

describe('历史回溯设置', () => {
  it('默认不授权 ACP，单独开启不改变内置设置', async () => {
    expect(await GET().json()).toEqual({ builtin: true, acp: false })
    expect(await (await save({ acp: true })).json()).toEqual({ builtin: true, acp: true })
    expect(domain.saveHistoryMcp).toHaveBeenCalledWith({ acp: true })
  })
  it('拒绝非布尔值、空参数和额外选择器', async () => {
    domain.saveHistoryMcp.mockClear()
    for (const body of [null, {}, { builtin: 1 }, { acp: 'true' }, { acp: true, conversationId: 'other' }]) {
      expect((await save(body)).status).toBe(400)
    }
    expect(domain.saveHistoryMcp).not.toHaveBeenCalled()
  })
})
