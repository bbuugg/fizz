/**
 * 这条测试在防什么回归：插件设置页试听时用错参数——没读当前保存值、把空串/脏字符串
 * 当成语速音调发去合成导致 400，或者把密钥/无关配置项带进合成请求。
 */
import { describe, expect, it } from 'vitest'
import type { TtsProviderSetting } from '@fizz/plugin/tts'
import { ttsPreviewPluginOptions } from './tts-preview'

const base = { title: 't', type: 'number' } as const

describe('ttsPreviewPluginOptions', () => {
  it('优先取当前 value，未设置的项回落 default，字符串数字转 number', () => {
    const settings: TtsProviderSetting[] = [
      { id: 'voice', title: '音色', type: 'select', default: 'v-default', value: 'v-current' },
      { id: 'format', title: '格式', type: 'select', default: 'mp3' },
      { id: 'rate', ...base, default: 0, value: '15' },
      { id: 'pitch', ...base, default: 5 },
      { id: 'volume', ...base, default: 0, value: 0 }
    ]
    expect(ttsPreviewPluginOptions(settings)).toEqual({
      voice: 'v-current', format: 'mp3', rate: 15, pitch: 5, volume: 0
    })
  })

  it('忽略空串、非法数字、secret 与无关设置项，不存在的项不带入', () => {
    const settings: TtsProviderSetting[] = [
      { id: 'voice', title: '音色', type: 'select', default: '  ' },
      { id: 'rate', ...base, value: 'abc' },
      { id: 'pitch', ...base, value: '' },
      { id: 'token', title: '密钥', type: 'string', secret: true, value: 'secret' },
      { id: 'apiUrl', title: '地址', type: 'string', value: 'https://example.com' }
    ]
    expect(ttsPreviewPluginOptions(settings)).toEqual({})
  })

  it('支持 language 覆盖并 trim 文本', () => {
    expect(ttsPreviewPluginOptions([
      { id: 'language', title: '语言', type: 'string', value: ' zh-CN ' }
    ])).toEqual({ language: 'zh-CN' })
  })
})
