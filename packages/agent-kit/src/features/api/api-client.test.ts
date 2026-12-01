/**
 * 「接口请求」发送载荷的组装（`buildSendRequest`）。
 *
 * 防的回归：**不许按方法丢 body**。新建请求的默认方法就是 `GET`，用户填好 JSON 正文再点
 * 发送时，一旦这里跟着 `method` 把正文摘掉，请求会**静默发出一个空 body** —— 目标接口回
 * 400，界面上却看不出哪里丢了东西（用户报过）。`GET` / `HEAD` 带正文由服务端用 undici 发
 * （原生 `fetch` 会拒绝），判方法只该有那一处。
 */
import { describe, expect, it } from 'vitest'
import { buildSendRequest } from './api-client'

const base = {
  method: 'GET',
  url: 'https://api.example.com/x',
  headers: [{ key: 'Content-Type', value: 'application/json' }],
  bodyType: 'raw' as const,
  body: '{"a":1}',
  urlencoded: [{ key: 'k', value: 'v' }],
  formFields: []
}

describe('接口请求：发送载荷', () => {
  it.each(['GET', 'HEAD', 'POST', 'PUT'])('%s 都原样带上 raw 正文', (method) => {
    const req = buildSendRequest({ ...base, method })

    expect(req.method).toBe(method)
    expect(req.body).toBe('{"a":1}')
    expect(req.url).toBe(base.url)
  })

  it('请求头走 pairsToHeaders：停用行与空键不发', () => {
    const req = buildSendRequest({
      ...base,
      headers: [
        { key: 'X-On', value: ' 1 ' },
        { key: 'X-Off', value: '2', enabled: false },
        { key: '  ', value: 'x' }
      ]
    })

    expect(req.headers).toEqual({ 'X-On': '1' })
  })

  it('两张表单原样带上（服务端按 bodyType 取用，切形态不丢内容）', () => {
    const req = buildSendRequest({
      ...base,
      method: 'POST',
      bodyType: 'form-data',
      urlencoded: [{ key: 'a', value: '1' }],
      formFields: [{ key: 'file', value: 'x.txt', isFile: true }]
    })

    expect(req.bodyType).toBe('form-data')
    expect(req.urlencoded).toEqual([{ key: 'a', value: '1' }])
    expect(req.formFields).toEqual([{ key: 'file', value: 'x.txt', isFile: true }])
  })
})
