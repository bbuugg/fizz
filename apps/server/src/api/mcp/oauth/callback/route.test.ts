/** 防回归：OAuth 回调页按结果返回状态码与 HTML（成功 200 / 失败 400）。 */
import { describe, expect, it, vi } from 'vitest'

const complete = vi.hoisted(() => vi.fn())

vi.mock('@/lib/server/mcp-oauth', () => ({
  completeMcpOAuthFromCallback: complete,
  mcpOAuthCallbackHtml: (outcome: { ok: boolean; title: string; message: string }) =>
    `<h1>${outcome.title}</h1><p>${outcome.message}</p>`
}))

import { GET } from './route'

describe('MCP OAuth 回调路由', () => {
  it('成功返回 200 与成功页', async () => {
    complete.mockResolvedValueOnce({ ok: true, title: '授权成功', message: 'ok' })
    const response = await GET(
      new Request('http://localhost:7801/api/mcp/oauth/callback?code=c&state=s')
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('授权成功')
    const params = complete.mock.calls.at(-1)?.[0] as URLSearchParams
    expect(params.get('code')).toBe('c')
    expect(params.get('state')).toBe('s')
  })

  it('失败返回 400 与失败页', async () => {
    complete.mockResolvedValueOnce({ ok: false, title: '授权失败', message: 'bad' })
    const response = await GET(
      new Request('http://localhost:7801/api/mcp/oauth/callback?error=access_denied')
    )
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('授权失败')
  })
})
