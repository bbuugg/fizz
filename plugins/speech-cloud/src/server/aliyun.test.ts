/**
 * 阿里云语音识别插件：设置声明 / provider 注册 / POP 签名 / Token 缓存 / SDK 调用参数 /
 * 流式会话（中间结果、句子拼接、异常收尾）/ 错误翻译。
 * `alibabacloud-nls` 用假客户端顶替，不发真实网络请求。
 */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdk = vi.hoisted(() => ({
  instances: [] as Array<{
    config: Record<string, unknown>
    handlers: Map<string, Array<(message: string) => void>>
    sent: Buffer[]
    startParam: Record<string, unknown> | null
    shutdownCalled: boolean
    emit(event: string, message?: string): void
    close(): Promise<string>
  }>
}))

vi.mock('alibabacloud-nls', () => {
  class SpeechTranscription {
    config: Record<string, unknown>
    handlers = new Map<string, Array<(message: string) => void>>()
    sent: Buffer[] = []
    startParam: Record<string, unknown> | null = null
    shutdownCalled = false

    constructor(config: Record<string, unknown>) {
      this.config = config
      sdk.instances.push(this)
    }

    defaultStartParams() {
      return {
        format: 'pcm',
        sample_rate: 16000,
        enable_intermediate_result: true,
        enable_punctuation_prediction: true,
        enable_inverse_text_normalization: true
      }
    }

    on(event: string, handler: (message: string) => void) {
      const list = this.handlers.get(event) ?? []
      list.push(handler)
      this.handlers.set(event, list)
    }

    emit(event: string, message = '') {
      for (const handler of this.handlers.get(event) ?? []) handler(message)
    }

    async start(param: Record<string, unknown>) {
      this.startParam = param
      return '{}'
    }

    async close() {
      this.emit('completed', JSON.stringify({ header: { name: 'TranscriptionCompleted' } }))
      return '{}'
    }

    shutdown() {
      this.shutdownCalled = true
      this.emit('closed')
    }

    sendAudio(data: Buffer) {
      this.sent.push(Buffer.from(data))
      return true
    }
  }
  return { SpeechTranscription }
})

import plugin, { __internals } from './aliyun'

interface CapturedSetting {
  id: string
  title: string
  type: string
  secret?: boolean
  default?: unknown
}

interface CapturedProvider {
  id: string
  name: string
  configured?: boolean
  missingReason?: string
  capabilities?: {
    streaming?: boolean
    languages?: readonly string[] | 'auto'
    maxDurationSec?: number
    hints?: boolean
  }
  test(host: unknown): Promise<string | void>
  open(
    options: Record<string, unknown>,
    host: unknown
  ): Promise<{
    streaming?: boolean
    feed?(pcm: Float32Array): Promise<{ committed: string; tentative: string } | null>
    finish(audio: { pcm: Float32Array; durationSec: number }): Promise<string>
    cancel?(): Promise<void>
  }>
}

function mount(config?: Record<string, unknown>) {
  const staticSettings = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')).settings as CapturedSetting[]
  const providerSettings = staticSettings
    .filter(item => item.id.startsWith('aliyun.'))
    .map(item => ({ ...item, id: item.id.slice('aliyun.'.length) }))
  const settings = new Map<string, CapturedSetting>(providerSettings.map(item => [item.id, item]))
  const providers: CapturedProvider[] = []
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn() },
    inject: (_deps: string[], cb: (c: unknown) => void) => {
      cb(ctx)
      return () => {}
    },
    ui: {
      setting: (item: CapturedSetting) => {
        settings.set(item.id, item)
      }
    },
    speech: {
      register: (input: CapturedProvider) => {
        providers.push(input)
        return () => {}
      }
    }
  }
  plugin.apply(ctx as never, config as never)
  return { settings, provider: providers[0]! }
}

function fakeHost() {
  const logs: string[] = []
  const controller = new AbortController()
  return {
    logs,
    controller,
    signal: controller.signal,
    log: (_level: string, message: string) => {
      logs.push(message)
    },
    audio: {
      encodeWav: vi.fn((pcm: Float32Array) => new Uint8Array(44 + pcm.length * 2))
    }
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('speech-cloud aliyun adapter', () => {
  beforeEach(() => {
    sdk.instances.length = 0
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('声明设置项并注册 provider；未填配置时 configured=false 且说明缺什么', () => {
    const { settings, provider } = mount({})
    for (const id of [
      'appKey',
      'accessKeyId',
      'accessKeySecret',
      'token',
      'gateway',
      'vocabularyId',
      'punctuation',
      'itn',
      'intermediate'
    ]) {
      expect(settings.has(id)).toBe(true)
    }
    expect(settings.get('accessKeyId')?.secret).toBe(true)
    expect(settings.get('accessKeySecret')?.secret).toBe(true)
    expect(settings.get('token')?.secret).toBe(true)
    expect(settings.get('gateway')?.default).toBe(
      'wss://nls-gateway.cn-shanghai.aliyuncs.com/ws/v1'
    )

    expect(provider.id).toBe('aliyun')
    expect(provider.configured).toBe(false)
    expect(provider.missingReason).toContain('AppKey')
    expect(provider.missingReason).toContain('AccessKey ID')
    expect(provider.missingReason).toContain('AccessKey Secret')
    expect(provider.missingReason).toContain('临时 Token')
    expect(provider.capabilities).toMatchObject({
      streaming: true,
      maxDurationSec: 300,
      hints: false
    })
  })

  it('只填 AppKey + 临时 Token，或 AppKey + AccessKey，都算配置齐备', () => {
    const withToken = mount({ appKey: 'app', token: 'tok' }).provider
    expect(withToken.configured).toBe(true)
    expect(withToken.missingReason).toBeUndefined()

    const withAk = mount({ appKey: 'app', accessKeyId: 'ak', accessKeySecret: 'sk' }).provider
    expect(withAk.configured).toBe(true)
    expect(withAk.missingReason).toBeUndefined()

    const missingSecret = mount({ appKey: 'app', accessKeyId: 'ak' }).provider
    expect(missingSecret.configured).toBe(false)
    expect(missingSecret.missingReason).toContain('AccessKey Secret')
    expect(missingSecret.missingReason).not.toContain('AccessKey ID')
  })

  it('CreateToken POP 签名与官方文档示例一致', () => {
    const params: Record<string, string> = {
      AccessKeyId: 'my_access_key_id',
      Action: 'CreateToken',
      Format: 'JSON',
      RegionId: 'cn-shanghai',
      SignatureMethod: 'HMAC-SHA1',
      SignatureVersion: '1.0',
      SignatureNonce: 'b924c8c3-6d03-4c5d-ad36-d984d3116788',
      Timestamp: '2019-04-18T08:32:31Z',
      Version: '2019-02-28'
    }
    expect(__internals.canonicalize(params)).toBe(
      'AccessKeyId=my_access_key_id&Action=CreateToken&Format=JSON&RegionId=cn-shanghai' +
        '&SignatureMethod=HMAC-SHA1&SignatureNonce=b924c8c3-6d03-4c5d-ad36-d984d3116788' +
        '&SignatureVersion=1.0&Timestamp=2019-04-18T08%3A32%3A31Z&Version=2019-02-28'
    )
    expect(__internals.signTokenRequest(params, 'my_access_key_secret')).toBe(
      'hHq4yNsPitlfDJ2L0nQPdugdEzM='
    )
  })

  it('流式会话：PCM 转 16-bit、发送音频、中间结果与句子拼接、finish 返回整段文本', async () => {
    const { provider } = mount({
      appKey: 'app',
      token: 'tok',
      vocabularyId: 'vocab-1',
      punctuation: false,
      itn: '0'
    })
    const host = fakeHost()
    const session = await provider.open({ sampleRate: 16000 }, host)
    expect(session.streaming).toBe(true)

    const client = sdk.instances[0]!
    expect(client.config).toMatchObject({ appkey: 'app', token: 'tok' })
    expect(client.startParam).toMatchObject({
      format: 'pcm',
      sample_rate: 16000,
      enable_intermediate_result: true,
      enable_punctuation_prediction: false,
      enable_inverse_text_normalization: false,
      vocabulary_id: 'vocab-1'
    })

    const pcm = new Float32Array([0, 0.5, -0.5, 1])
    expect(await session.feed!(pcm)).toBeNull()
    const sent = client.sent[0]!
    expect(sent.length).toBe(8)
    expect(sent.readInt16LE(0)).toBe(0)
    expect(sent.readInt16LE(2)).toBe(16384)
    expect(sent.readInt16LE(4)).toBe(-16384)
    expect(sent.readInt16LE(6)).toBe(32767)

    client.emit('changed', JSON.stringify({ payload: { result: '你好' } }))
    expect(await session.feed!(new Float32Array(1))).toEqual({
      committed: '',
      tentative: '你好'
    })
    client.emit('end', JSON.stringify({ payload: { result: ' 你好。 ' } }))
    expect(await session.feed!(new Float32Array(1))).toEqual({
      committed: '你好。',
      tentative: ''
    })
    client.emit('end', JSON.stringify({ payload: { result: '世界' } }))

    expect(await session.finish!({ pcm: new Float32Array(0), durationSec: 0.1 })).toBe('你好。世界')
    expect(client.shutdownCalled).toBe(true)
  })

  it('关闭中间结果时 session.streaming=false 且 feed 不返回预览', async () => {
    const { provider } = mount({ appKey: 'app', token: 'tok', intermediate: false })
    const session = await provider.open({ sampleRate: 16000 }, fakeHost())
    expect(session.streaming).toBe(false)
    const client = sdk.instances[0]!
    client.emit('changed', JSON.stringify({ payload: { result: '预览' } }))
    expect(await session.feed!(new Float32Array(2))).toBeNull()
  })

  it('AccessKey 模式自动获取 Token 并缓存；临时 Token 优先', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ Token: { Id: 'tok-auto', ExpireTime: Math.floor(Date.now() / 1000) + 3600 } })
    )
    vi.stubGlobal('fetch', fetchMock)

    const { provider } = mount({ appKey: 'app', accessKeyId: 'ak-cache', accessKeySecret: 'sk-cache' })
    const host = fakeHost()
    await provider.open({ sampleRate: 16000 }, host)
    expect(fetchMock).toHaveBeenCalledOnce()
    const url = String(fetchMock.mock.calls[0]![0])
    expect(url).toContain('Action=CreateToken')
    expect(url).toContain('AccessKeyId=ak-cache')
    expect(url).toContain('Signature=')
    expect(sdk.instances[0]!.config.token).toBe('tok-auto')

    // 第二次命中缓存，不再请求
    await provider.open({ sampleRate: 16000 }, host)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(sdk.instances[1]!.config.token).toBe('tok-auto')

    // 同时填了临时 Token：优先用它，不请求 CreateToken
    const manual = mount({
      appKey: 'app',
      accessKeyId: 'ak-cache',
      accessKeySecret: 'sk-cache',
      token: 'tok-manual'
    }).provider
    await manual.open({ sampleRate: 16000 }, host)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(sdk.instances[2]!.config.token).toBe('tok-manual')
  })

  it('CreateToken 失败翻译成人话并保留 RequestId', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          {
            Code: 'InvalidAccessKeyId.NotFound',
            Message: 'Specified access key is not found.',
            RequestId: 'req-1'
          },
          404
        )
      )
    )
    const { provider } = mount({
      appKey: 'app',
      accessKeyId: 'ak-fail',
      accessKeySecret: 'sk-fail'
    })
    await expect(provider.open({ sampleRate: 16000 }, fakeHost())).rejects.toThrow(
      /AccessKey ID 不存在.*req-1/
    )
  })

  it('TaskFailed / 错误翻译：Appkey 不存在、Token 无效、未知错误', () => {
    const appkey = __internals.explainTaskError(
      JSON.stringify({
        header: { status: 40020105, status_text: 'Meta:APPKEY_NOT_EXIST:Appkey not exist!' }
      })
    )
    expect(appkey.message).toContain('Appkey 不存在')

    const token = __internals.explainTaskError(
      JSON.stringify({
        header: { status: 40000001, status_text: 'Gateway:ACCESS_DENIED:The token is invalid!' }
      })
    )
    expect(token.message).toContain('Token 无效')

    const unknown = __internals.explainTaskError(
      JSON.stringify({ header: { status: 49999999, status_text: 'Something odd' } })
    )
    expect(unknown.message).toContain('49999999')
    expect(unknown.message).toContain('Something odd')
  })

  it('识别中收到 failed 事件后 feed 抛出翻译后的错误', async () => {
    const { provider } = mount({ appKey: 'app', token: 'tok' })
    const session = await provider.open({ sampleRate: 16000 }, fakeHost())
    const client = sdk.instances[0]!
    client.emit(
      'failed',
      JSON.stringify({
        header: { status: 40000001, status_text: 'Gateway:ACCESS_DENIED:The token is invalid!' }
      })
    )
    await expect(session.feed!(new Float32Array(2))).rejects.toThrow(/Token 无效/)
    await session.cancel!()
  })

  it('收尾时连接直接断开（没有 completed）会报错而不是一直等', async () => {
    const { provider } = mount({ appKey: 'app', token: 'tok' })
    const session = await provider.open({ sampleRate: 16000 }, fakeHost())
    const client = sdk.instances[0]!
    client.close = () => {
      client.emit('closed')
      return new Promise<string>(() => {})
    }
    await expect(
      session.finish!({ pcm: new Float32Array(0), durationSec: 0.1 })
    ).rejects.toThrow(/连接已关闭/)
  })

  it('test() 用一段静音走完整会话，验证凭据与网关', async () => {
    const { provider } = mount({ appKey: 'app', token: 'tok' })
    const host = fakeHost()
    const message = await provider.test(host)
    expect(message).toBe('连接成功，凭据有效')
    expect(sdk.instances).toHaveLength(1)
    const client = sdk.instances[0]!
    expect(client.startParam).toMatchObject({ enable_intermediate_result: false })
    expect(client.sent.length).toBe(4)
    expect(client.shutdownCalled).toBe(true)
    expect(host.logs.some((line) => line.includes('连接测试通过'))).toBe(true)
  })

  it('设置解析：布尔字符串归一化、默认网关与空值处理', () => {
    const settings = __internals.readSettings({
      appKey: ' app ',
      punctuation: 'false',
      itn: 0,
      intermediate: 'yes'
    })
    expect(settings.appKey).toBe('app')
    expect(settings.gateway).toBe('wss://nls-gateway.cn-shanghai.aliyuncs.com/ws/v1')
    expect(settings.punctuation).toBe(false)
    expect(settings.itn).toBe(false)
    expect(settings.intermediate).toBe(true)
  })
})
