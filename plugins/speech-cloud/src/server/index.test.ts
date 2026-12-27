/** 防止合并后厂商配置串用、启停互相影响，以及共享 i18n 词典覆盖。全程不联网、不加载真实 SDK。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validateSettingItems } from '../../../../packages/plugin/src/services/ui'
import plugin from './index'

const manifest = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8'))

type Provider = {
  id: string
  name: string
  configured: boolean
  missingReason?: string
  capabilities: { streaming: boolean; maxDurationSec: number }
}

function mount(config: Record<string, unknown> = {}, language: 'zh' | 'en' = 'zh') {
  let dictionary: Record<string, Record<string, string>> = {}
  const providers: Provider[] = []
  const ctx = {
    has: (name: string) => name === 'i18n',
    i18n: {
      provide: (messages: typeof dictionary) => { dictionary = messages },
      t: (key: string, vars?: Record<string, string | number>) => {
        const text = dictionary[language]?.[key] ?? dictionary.zh?.[key] ?? key
        return text.replace(/\{(\w+)\}/g, (match, key: string) => String(vars?.[key] ?? match))
      }
    },
    inject: (_deps: string[], cb: (ctx: unknown) => void) => cb(ctx),
    speech: { register: (provider: Provider) => providers.push(provider) }
  }
  plugin.apply(ctx as never, config)
  return providers
}

const enabled = { 'aliyun.enabled': true, 'baidu.enabled': true, 'tencent.enabled': true }

describe('云端语音识别', () => {
  it('清单通过宿主设置校验，三个分组各自有启用开关，凭据保留密钥保护', () => {
    const settings = validateSettingItems(manifest.settings)
    expect(new Set(settings.map(item => item.section))).toEqual(new Set(['阿里云', '百度', '腾讯云']))
    expect(new Set(settings.map(item => item.id)).size).toBe(settings.length)
    expect(settings.filter(item => item.id.endsWith('.enabled')).map(item => item.default)).toEqual([false, false, false])
    expect(settings.find(item => item.id === 'aliyun.accessKeySecret')?.secret).toBe(true)
    expect(settings.find(item => item.id === 'baidu.secretKey')?.secret).toBe(true)
    expect(settings.find(item => item.id === 'tencent.secretKey')?.secret).toBe(true)
  })

  it('默认不启用任何厂商，禁用的厂商即使有凭据也不注册', () => {
    expect(mount()).toEqual([])
    expect(mount({ 'baidu.enabled': false, 'baidu.apiKey': 'key', 'baidu.secretKey': 'secret' })).toEqual([])
  })

  it('三家能同时注册，保留流式能力差异，未配置状态各自独立', () => {
    const providers = mount({ ...enabled, 'aliyun.appKey': 'app', 'aliyun.token': 'token' })
    expect(providers.map(provider => provider.id)).toEqual(['aliyun', 'baidu', 'tencent'])
    expect(providers.map(provider => provider.configured)).toEqual([true, false, false])
    expect(providers.map(provider => provider.capabilities.streaming)).toEqual([true, false, false])
    expect(providers.map(provider => provider.capabilities.maxDurationSec)).toEqual([300, 60, 60])
    expect(providers.map(provider => provider.name)).toEqual(['阿里云语音识别', '百度语音识别', '腾讯云语音识别'])
  })

  it('同名 secretKey 不串到另一家，顶层旧配置不被读取', () => {
    const providers = mount({ ...enabled, 'baidu.apiKey': 'key', 'baidu.secretKey': 'secret', 'tencent.secretId': 'id', secretKey: 'old-key' })
    expect(providers.map(provider => provider.configured)).toEqual([false, true, false])
    expect(providers[2]!.missingReason).toContain('SecretKey')
  })

  it('共享词典不会覆盖厂商名称，连接错误也使用对应厂商的英文词条', () => {
    const providers = mount(enabled, 'en')
    expect(providers.map(provider => provider.name)).toEqual([
      'Aliyun speech recognition', 'Baidu speech recognition', 'Tencent Cloud speech recognition'
    ])
    expect(providers[0]!.missingReason).toContain('AppKey')
    expect(providers[1]!.missingReason).toContain('API Key')
    expect(providers[2]!.missingReason).toContain('SecretId')
  })
})
