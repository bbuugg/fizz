/**
 * 防回归：运行中改上下文窗口必须改到**那一条 run** 的活值上，并按模型上限 / 最小值夹住。
 * 这是「滑块松手后立即生效」的上行通道；run 不存在 / 已结束 / ACP 幂等空成功。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MIN_CONTEXT_WINDOW } from '@fizz/workspace/model-settings'

const mock = vi.hoisted(() => ({
  run: null as null | {
    requestId: string
    contextWindow?: number
    contextWindowMax?: number
    finishedAt?: number
    updateContextWindow?: (value: number) => Promise<boolean>
  },
  getRun: vi.fn((_requestId: string) => mock.run)
}))

vi.mock('@/lib/server/chat-run', () => ({ getRun: mock.getRun }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: async (request: Request) => {
    try {
      return JSON.parse(await request.text())
    } catch {
      return null
    }
  },
  jsonError: (status: number, message: string) =>
    Response.json({ error: message }, { status })
}))

import { POST } from './route'

function request(body: unknown) {
  return new Request('http://localhost/api/chat/context-window', {
    method: 'POST',
    body: JSON.stringify(body)
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.run = { requestId: 'run-1', contextWindow: 100_000, contextWindowMax: 64_000 }
})

describe('POST /api/chat/context-window', () => {
  it('容器转发夹取后的活值，恢复上限也走同一条通道', async () => {
    const forward = vi.fn(async () => true)
    mock.run!.updateContextWindow = forward
    expect(await (await POST(request({ requestId: 'run-1', contextWindow: 32_000 }))).json()).toEqual({ updated: true })
    expect(forward).toHaveBeenLastCalledWith(32_000)
    await POST(request({ requestId: 'run-1', contextWindow: null }))
    expect(forward).toHaveBeenLastCalledWith(64_000)
  })

  it('容器转发失败不能冒充更新成功', async () => {
    mock.run!.updateContextWindow = vi.fn(async () => { throw new Error('offline') })
    expect((await POST(request({ requestId: 'run-1', contextWindow: 32_000 }))).status).toBe(502)
  })

  it('改活值并夹到模型上限 / 最小窗口', async () => {
    const ok = await POST(request({ requestId: 'run-1', contextWindow: 32_000 }))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ updated: true })
    expect(mock.run?.contextWindow).toBe(32_000)

    await POST(request({ requestId: 'run-1', contextWindow: 200_000 }))
    expect(mock.run?.contextWindow).toBe(64_000)

    await POST(request({ requestId: 'run-1', contextWindow: 1 }))
    expect(mock.run?.contextWindow).toBe(MIN_CONTEXT_WINDOW)

    // null = 恢复模型上限：由服务端按本轮模型的上限解析
    await POST(request({ requestId: 'run-1', contextWindow: null }))
    expect(mock.run?.contextWindow).toBe(64_000)
  })

  it('已结束 / ACP / 不存在的 run 幂等空成功，不改任何东西', async () => {
    mock.run!.finishedAt = 1
    expect(await (await POST(request({ requestId: 'run-1', contextWindow: 32_000 }))).json()).toEqual({ updated: false })
    expect(mock.run?.contextWindow).toBe(100_000)

    mock.run!.finishedAt = undefined
    mock.run!.contextWindow = undefined
    expect(await (await POST(request({ requestId: 'run-1', contextWindow: 32_000 }))).json()).toEqual({ updated: false })

    mock.getRun.mockReturnValueOnce(null)
    expect(await (await POST(request({ requestId: 'gone', contextWindow: 32_000 }))).status).toBe(200)
  })

  it('坏参数直接 400', async () => {
    expect((await POST(request({ requestId: 'run-1' }))).status).toBe(400)
    expect((await POST(request({ requestId: 'run-1', contextWindow: '32k' }))).status).toBe(400)
    expect((await POST(request(null))).status).toBe(400)
  })

  it('请求体是非对象 JSON 时返回 400，不在 `in` 校验处抛成 500', async () => {
    // parseJsonBody 只保证是合法 JSON：数字 / 布尔 / 字符串 / 数组都会走到 POST 里。
    // 直接对它们做 `'contextWindow' in body` 会抛 TypeError，被服务器兜成 500。
    for (const raw of [1, true, 'a string', [], [1, 2]]) {
      const res = await POST(request(raw))
      expect(res.status).toBe(400)
      // 必须走「请求体非法」这条分支，而不是靠 `typeof body?.requestId` 的短路碰巧兜住
      expect(await res.json()).toEqual({ error: '请求体不是合法 JSON' })
    }
    expect(mock.getRun).not.toHaveBeenCalled()
  })
})
