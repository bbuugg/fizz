/** 防止 .localhost 子域名走公网 DNS、重写虚拟主机名，或只显示 fetch failed。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeHttp } from './http'

vi.mock('undici', () => ({ Agent: class {
  constructor(public options: { connect?: { lookup?: Function } }) {}
  async close() {}
} }))

describe('API 请求的本机域名', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('保留 URL，仅将 .localhost 连接解析到回环地址', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: any) => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)
    const url = 'http://api.ac.localhost/api/system/company'
    await executeHttp({ method: 'GET', url })
    const [target, init] = fetchMock.mock.calls[0]
    expect(target).toBe(url)
    const cb = vi.fn()
    init.dispatcher.options.connect.lookup('api.ac.localhost', { all: true }, cb)
    expect(cb).toHaveBeenCalledWith(null, [{ address: '127.0.0.1', family: 4 }, { address: '::1', family: 6 }])
  })
  it('普通域名不改解析，展示底层连接失败原因', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: any) => {
      throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:80') })
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await executeHttp({ method: 'GET', url: 'http://api.localhost.example.org' })
    expect(fetchMock.mock.calls[0][1].dispatcher.options.connect?.lookup).toBeUndefined()
    expect(result.error).toContain('ECONNREFUSED')
  })
})
