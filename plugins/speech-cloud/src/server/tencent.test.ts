/**
 * 腾讯云语音识别插件：设置声明 / provider 注册 / 热词与引擎映射 / SDK 调用参数 / 错误翻译。
 * SDK 用 mock 顶替，不发真实网络请求。
 */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { recognizeMock, clientOptions } = vi.hoisted(() => ({
  recognizeMock: vi.fn(),
  clientOptions: [] as unknown[]
}))

vi.mock('tencentcloud-sdk-nodejs-asr', () => ({
  asr: {
    v20190614: {
      Client: class {
        constructor(options: unknown) {
          clientOptions.push(options)
        }
        SentenceRecognition(req: unknown) {
          return recognizeMock(req)
        }
      }
    }
  }
}))

import plugin, { __internals } from './tencent'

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
  open(options: Record<string, unknown>, host: unknown): Promise<{
    streaming?: boolean
    finish(audio: { pcm: Float32Array; durationSec: number }): Promise<string>
  }>
}

function mount(config?: Record<string, unknown>) {
  const staticSettings = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')).settings as CapturedSetting[]
  const providerSettings = staticSettings
    .filter(item => item.id.startsWith('tencent.'))
    .map(item => ({ ...item, id: item.id.slice('tencent.'.length) }))
  const settings = new Map<string, CapturedSetting>(providerSettings.map(item => [item.id, item]))
  const providers: CapturedProvider[] = []
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn() },
    inject: (_deps: string[], cb: (c: unknown) => void) => {
      cb(ctx)
      return () => {}
    },
    ui: {
      icon: vi.fn(),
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
  return {
    logs,
    signal: new AbortController().signal,
    log: (_level: string, message: string) => {
      logs.push(message)
    },
    audio: {
      encodeWav: vi.fn((pcm: Float32Array) => new Uint8Array(44 + pcm.length * 2))
    }
  }
}

describe('speech-cloud tencent adapter', () => {
  beforeEach(() => {
    recognizeMock.mockReset()
    clientOptions.length = 0
  })

  it('声明设置项并注册 provider；未填密钥时 configured=false 且给出原因', () => {
    const { settings, provider } = mount({})
    for (const id of [
      'secretId',
      'secretKey',
      'region',
      'engine',
      'hotwords',
      'hotwordId',
      'customizationId',
      'filterDirty',
      'filterModal',
      'filterPunc',
      'convertNumMode'
    ]) {
      expect(settings.has(id)).toBe(true)
    }
    expect(settings.get('secretId')?.secret).toBe(true)
    expect(settings.get('secretKey')?.secret).toBe(true)

    expect(provider.id).toBe('tencent')
    expect(provider.configured).toBe(false)
    expect(provider.missingReason).toContain('SecretId')
    expect(provider.missingReason).toContain('SecretKey')
    expect(provider.capabilities).toMatchObject({
      streaming: false,
      maxDurationSec: 60,
      hints: true
    })
    expect(provider.capabilities?.languages).toContain('zh')
    expect(provider.capabilities?.languages).toContain('yue')
  })

  it('填了 SecretId / SecretKey 后 configured=true', () => {
    const { provider } = mount({ secretId: 'id', secretKey: 'key' })
    expect(provider.configured).toBe(true)
    expect(provider.missingReason).toBeUndefined()
  })

  it('finish 用官方 SDK 调 SentenceRecognition，带上引擎 / 热词 / 过滤参数', async () => {
    recognizeMock.mockResolvedValue({ Result: ' 你好世界 ' })
    const { provider } = mount({
      secretId: 'id',
      secretKey: 'key',
      region: 'ap-guangzhou',
      hotwords: '腾讯云, 语音识别|高',
      filterPunc: '2',
      convertNumMode: '0'
    })
    const host = fakeHost()
    const session = await provider.open({ language: 'en', hints: ['ASR'], sampleRate: 16000 }, host)
    expect(session.streaming).toBe(false)

    const wavBytes = 44 + 1600 * 2
    const text = await session.finish({ pcm: new Float32Array(1600), durationSec: 0.1 })
    expect(text).toBe('你好世界')

    expect(clientOptions[0]).toMatchObject({
      credential: { secretId: 'id', secretKey: 'key' },
      region: 'ap-guangzhou'
    })
    const req = recognizeMock.mock.calls[0]![0] as Record<string, unknown>
    expect(req).toMatchObject({
      EngSerViceType: '16k_en',
      SourceType: 1,
      VoiceFormat: 'wav',
      DataLen: wavBytes,
      FilterPunc: 2,
      ConvertNumMode: 0
    })
    expect(typeof req.Data).toBe('string')
    expect(String(req.Data)).not.toMatch(/\n/)
    expect(req.HotwordList).toBe('腾讯云|10,语音识别高|10,ASR|10')
    expect(host.logs.some((line) => line.includes('engine=16k_en'))).toBe(true)
  })

  it('test() 发一段静音 WAV 验证凭据，返回提示文案', async () => {
    recognizeMock.mockResolvedValue({ Result: '' })
    const { provider } = mount({ secretId: 'id', secretKey: 'key' })
    const message = await provider.test(fakeHost())
    expect(message).toBe('连接成功，凭据有效')
    expect(recognizeMock).toHaveBeenCalledOnce()
  })

  it('SDK 错误翻译成人话（保留原码与 RequestId）', () => {
    const notRegistered = __internals.explainError({
      code: 'FailedOperation.UserNotRegistered',
      message: 'not registered',
      requestId: 'req-1'
    })
    expect(notRegistered.message).toContain('开通')
    expect(notRegistered.message).toContain('req-1')

    const unknown = __internals.explainError({ code: 'Some.NewCode', message: 'boom' })
    expect(unknown.message).toBe('Some.NewCode：boom')
  })

  it('热词解析：去掉分隔符、去重、截断、限量', () => {
    expect(__internals.parseHotwords('腾讯云, 语音识别|高，ASR\n腾讯云')).toEqual([
      '腾讯云',
      '语音识别高',
      'ASR'
    ])
    const many = Array.from({ length: 200 }, (_, i) => `词${i}`).join(',')
    expect(__internals.parseHotwords(many)).toHaveLength(128)
    expect(__internals.parseHotwords('a'.repeat(50))[0]).toHaveLength(30)
  })

  it('引擎解析：显式设置优先，否则按语言映射，认不出回落中文通用', () => {
    const base = __internals.readSettings({ secretId: 'i', secretKey: 'k' })
    expect(__internals.resolveEngine(base, 'en')).toBe('16k_en')
    expect(__internals.resolveEngine(base, 'yue')).toBe('16k_yue')
    expect(__internals.resolveEngine(base, 'auto')).toBe('16k_zh')
    expect(__internals.resolveEngine({ ...base, engine: '16k_zh-PY' }, 'en')).toBe('16k_zh-PY')
  })
})
