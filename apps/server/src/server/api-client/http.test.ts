/**
 * 服务端 HTTP 执行器（`executeHttp`）的发送口径。
 *
 * 防的回归：
 * - **按方法丢 body**：`GET` / `HEAD` 带正文是允许的（走 undici），不能因为原生 fetch
 *   拒绝就把它摘掉 —— 那会让「我明明填了请求体」变成静默的空 body 请求；
 * - **用户带进来的帧头**：`Content-Length` / `Transfer-Encoding` 必须丢掉，
 *   否则 cURL 导入时抄来的旧长度会让 undici 抛 `RequestContentLengthMismatchError`
 *   （用户看到的就是「填了 body 却报错」）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const undiciRequest = vi.hoisted(() => vi.fn())

vi.mock('undici', () => ({
  Agent: class {},
  request: undiciRequest
}))

import { executeHttp } from './http'

/** `undici.request` 的最小假响应：一个能 for-await 的 body + headers.forEach */
function fakeUndiciResponse(): unknown {
  return {
    statusCode: 200,
    headers: {
      forEach: (cb: (value: string, key: string) => void) => cb('application/json', 'content-type')
    },
    body: (async function* () {
      yield Buffer.from('{"ok":true}')
    })()
  }
}

afterEach(() => {
  undiciRequest.mockReset()
  vi.unstubAllGlobals()
})

describe('executeHttp：请求体与帧头', () => {
  it('GET 带正文交给 undici 发（原生 fetch 会拒绝这种组合）', async () => {
    undiciRequest.mockResolvedValueOnce(fakeUndiciResponse())

    const res = await executeHttp({
      method: 'GET',
      url: 'https://api.example.com/x',
      headers: { 'Content-Type': 'application/json' },
      body: '{"q":1}'
    })

    expect(res.status).toBe(200)
    expect(res.body).toBe('{"ok":true}')
    expect(undiciRequest).toHaveBeenCalledTimes(1)
    const init = undiciRequest.mock.calls[0]![1] as Record<string, unknown>
    expect(init.body).toBe('{"q":1}')
    expect(init.method).toBe('GET')
  })

  it('POST 的 raw 正文原样发出，用户填的 Content-Length 被丢掉', async () => {
    const fetchMock = vi.fn(
      async (_input: string | URL, _init?: RequestInit): Promise<Response> =>
        new Response('ok', { status: 200 })
    )
    vi.stubGlobal('fetch', fetchMock)

    const res = await executeHttp({
      method: 'POST',
      url: 'https://api.example.com/x',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '999' },
      body: '{"a":1}'
    })

    expect(res.status).toBe(200)
    const init = fetchMock.mock.calls[0]![1] as RequestInit
    expect(init.body).toBe('{"a":1}')
    const headers = init.headers as Record<string, string>
    expect(headers['Content-Length']).toBeUndefined()
    expect(headers['content-length']).toBeUndefined()
    expect(headers['Content-Type']).toBe('application/json')
  })
})
