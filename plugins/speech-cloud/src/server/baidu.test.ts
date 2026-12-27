/** 防止百度适配器合并后丢失配置、语言映射和独立连接测试；网络与音频编码均用 mock。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import plugin from './index'

type Context = Parameters<typeof plugin.apply>[0]
type Provider = Parameters<Context['speech']['register']>[0]

const fetchMock = vi.fn<typeof fetch>()

function mount(config: Record<string, unknown> = {}) {
  const providers: Provider[] = []
  const ctx = {
    inject: (_deps: string[], callback: (ctx: unknown) => void) => callback(ctx),
    speech: { register: (provider: Provider) => providers.push(provider) }
  }
  plugin.apply(ctx as never, {
    'baidu.enabled': true,
    'baidu.apiKey': 'baidu-key',
    'baidu.secretKey': 'baidu-secret',
    ...config
  })
  return providers[0]!
}

function host() {
  return {
    signal: new AbortController().signal,
    log: vi.fn(),
    audio: { encodeWav: vi.fn(() => new Uint8Array([1, 2, 3, 4])) }
  }
}

function json(data: unknown) {
  return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
}

describe('speech-cloud baidu adapter', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('连接测试只验证百度凭据，不发送音频', async () => {
    fetchMock.mockResolvedValueOnce(json({ access_token: 'token', expires_in: 3600 }))
    const provider = mount()
    expect(await provider.test!(host())).toBe('连接成功，凭据有效')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://aip.baidubce.com/oauth/2.0/token')
    expect(String(options?.body)).toContain('client_id=baidu-key')
    expect(String(options?.body)).toContain('client_secret=baidu-secret')
  })

  it('识别使用本组模型、cuid 与凭据，发送 JSON 音频并返回转写', async () => {
    fetchMock.mockResolvedValueOnce(json({ access_token: 'recognize-token', expires_in: 3600 }))
    fetchMock.mockResolvedValueOnce(json({ err_no: 0, result: ['hello ', 'world'] }))
    const provider = mount({ 'baidu.apiKey': 'recognize-key', 'baidu.cuid': 'cloud-client', 'baidu.devPid': '1737' })
    const session = await provider.open({ sampleRate: 16000, language: 'zh' }, host())
    expect(await session.finish({ pcm: new Float32Array(16), durationSec: 0.001 })).toBe('hello world')
    expect(fetchMock.mock.calls[1]![0]).toBe('https://vop.baidu.com/server_api')
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toMatchObject({
      token: 'recognize-token', dev_pid: 1737, cuid: 'cloud-client', speech: 'AQIDBA==', format: 'wav'
    })
  })

  it('凭据失效明确报错，不回退调用其他厂商', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'invalid_client', error_description: 'unknown client id' }))
    const provider = mount()
    await expect(provider.test!(host())).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
