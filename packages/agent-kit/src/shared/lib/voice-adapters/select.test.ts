/**
 * 语音适配器选择规则护栏。
 *
 * 这几条一旦错，症状都很隐蔽：
 * - 用户明确选了浏览器识别、却被「服务端可用」顶掉 → 设置看起来没生效；
 * - 用户选了某个云端服务但它没配密钥，却偷偷换成另一个 → 账单 / 隐私预期全乱；
 * - 自动模式下有已配置的服务端服务却用了浏览器 → 桌面端（没有 Web Speech）直接不可用。
 */
import { describe, expect, it } from 'vitest'
import type { SpeechProviderInfo } from '@fizz/plugin/speech'
import { resolveVoiceEngine, voiceEngineNoneMessage } from './select'

function provider(
  id: string,
  configured = true,
  extra: Partial<SpeechProviderInfo> = {}
): SpeechProviderInfo {
  return {
    id,
    name: `服务 ${id}`,
    pluginId: 'speech-demo',
    pluginName: '演示插件',
    capabilities: {
      streaming: false,
      languages: ['zh', 'en'],
      maxDurationSec: 60,
      hints: true
    },
    configured,
    ...(configured ? {} : { missingReason: '请先填写密钥' }),
    settings: [],
    ...extra
  }
}

const PLUGIN_ID = 'plugin:speech-cloud:tencent'

describe('resolveVoiceEngine', () => {
  it('显式选浏览器：支持就用浏览器，不支持就是 none（不偷偷换服务端）', () => {
    expect(resolveVoiceEngine('browser', [], true, true)).toEqual({
      kind: 'browser',
      adapterId: 'browser'
    })
    const none = resolveVoiceEngine('browser', [provider(PLUGIN_ID)], false, true)
    expect(none).toMatchObject({ kind: 'none', reason: 'browser-unavailable' })
  })

  it('显式选某个 provider：已配置就用它，未配置 / 不存在都不偷偷换', () => {
    const configured = provider(PLUGIN_ID)
    expect(resolveVoiceEngine(PLUGIN_ID, [configured], true, true)).toMatchObject({
      kind: 'server',
      adapterId: PLUGIN_ID,
      provider: configured
    })

    const unconfigured = provider(PLUGIN_ID, false)
    const notConfigured = resolveVoiceEngine(PLUGIN_ID, [unconfigured], true, true)
    expect(notConfigured).toMatchObject({ kind: 'none', reason: 'provider-not-configured' })
    expect(voiceEngineNoneMessage(notConfigured as never)).toContain('请先填写密钥')

    const missing = resolveVoiceEngine('plugin:gone:x', [configured], true, true)
    expect(missing).toMatchObject({ kind: 'none', reason: 'provider-not-found' })
  })

  it('auto：有已配置的服务端 provider 就用它（即使浏览器识别可用）', () => {
    const first = provider('plugin:a:x', false)
    const second = provider('plugin:b:y', true)
    expect(resolveVoiceEngine('auto', [first, second], true, true)).toMatchObject({
      kind: 'server',
      adapterId: 'plugin:b:y',
      provider: second
    })
  })

  it('auto：没有已配置的服务端 provider → 浏览器识别', () => {
    expect(resolveVoiceEngine('auto', [], true, true)).toEqual({
      kind: 'browser',
      adapterId: 'browser'
    })
    expect(resolveVoiceEngine('auto', [provider('plugin:a:x', false)], true, true)).toEqual({
      kind: 'browser',
      adapterId: 'browser'
    })
  })

  it('auto：浏览器不可用（桌面端）但服务端 provider 已配置 → 服务端', () => {
    const p = provider(PLUGIN_ID)
    expect(resolveVoiceEngine('auto', [p], false, true)).toMatchObject({
      kind: 'server',
      adapterId: PLUGIN_ID
    })
  })

  it('auto：两个都没有 → none 并给出原因', () => {
    expect(resolveVoiceEngine('auto', [], false, true)).toMatchObject({
      kind: 'none',
      reason: 'no-provider'
    })
    const unconfigured = resolveVoiceEngine('auto', [provider(PLUGIN_ID, false)], false, true)
    expect(unconfigured).toMatchObject({ kind: 'none', reason: 'provider-not-configured' })
    // 没连上服务端（provider 清单拿不到）且浏览器不可用
    expect(resolveVoiceEngine('auto', [], false, false)).toMatchObject({
      kind: 'none',
      reason: 'no-provider'
    })
  })

  it('连不上服务端时：显式选的 provider 视为不可用，auto 回落浏览器', () => {
    expect(resolveVoiceEngine(PLUGIN_ID, [], true, false)).toMatchObject({
      kind: 'none',
      reason: 'provider-not-found'
    })
    expect(resolveVoiceEngine('auto', [], true, false)).toEqual({
      kind: 'browser',
      adapterId: 'browser'
    })
  })

  it('空串按 auto 处理', () => {
    expect(resolveVoiceEngine('', [], true, true)).toEqual({ kind: 'browser', adapterId: 'browser' })
  })

  it('显式选「无」：一律不可用（即使有已配置的服务端 provider 或浏览器可用）', () => {
    const selection = resolveVoiceEngine('none', [provider(PLUGIN_ID)], true, true)
    expect(selection).toEqual({ kind: 'none', adapterId: 'none', reason: 'disabled' })
    expect(voiceEngineNoneMessage(selection as never)).toContain('已关闭')
  })
})
