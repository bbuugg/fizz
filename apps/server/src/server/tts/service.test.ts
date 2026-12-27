/** 防回归：合成失败必须在应用日志留下可定位原因，不记录正文 / 音频；超时不能依赖插件主动响应 signal。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ synthesize: vi.fn(), test: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), unregister: vi.fn(), prefs: {} as Record<string, string> }))
vi.mock('@fizz/workspace', () => ({ appLog: { info: mocks.info, warn: mocks.warn, error: mocks.error } }))
vi.mock('@/lib/server/state', () => ({ domain: { getPrefs: () => mocks.prefs } }))
vi.mock('./active', () => ({ registerActiveTtsRequest: () => mocks.unregister }))
vi.mock('./providers', () => ({ getRegisteredTtsProviders: async () => [{ id: 'plugin:edge-tts:edge', pluginId: 'edge-tts', registration: { name: 'Edge TTS', synthesize: mocks.synthesize, test: mocks.test } }] }))
import { synthesizeSpeech, testTtsProvider } from './service'
beforeEach(() => {
  vi.clearAllMocks()
  mocks.prefs = {}
  mocks.synthesize.mockResolvedValue({ base64: 'YXVkaW8=', mime: 'audio/mpeg' })
  mocks.test.mockResolvedValue('ok')
})
afterEach(() => { vi.useRealTimers() })

describe('TTS diagnostics', () => {
  it('上游异常即使 message 为空也有错误提示和日志，保留 cause 的网络错误码', async () => {
    mocks.synthesize.mockRejectedValue(new Error('', { cause: Object.assign(new Error('connect failed'), { code: 'ECONNRESET' }) }))
    await expect(synthesizeSpeech({ text: 'private text' })).rejects.toThrow(/Edge TTS/)
    expect(mocks.error).toHaveBeenCalledWith('tts', expect.stringContaining('合成失败'), expect.stringContaining('ECONNRESET'))
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('private text')
  })
  it('成功记录 provider、耗时和音频大小，不记录合成文本或 base64', async () => {
    await synthesizeSpeech({ text: 'private text' })
    expect(mocks.info).toHaveBeenCalledWith('tts', expect.stringContaining('合成完成'), expect.any(String))
    const logs = JSON.stringify(mocks.info.mock.calls)
    expect(logs).toContain('plugin:edge-tts:edge')
    expect(logs).not.toContain('private text')
    expect(logs).not.toContain('YXVkaW8=')
  })
  it('插件忽略取消时仍在 120 秒结束请求，超时原因进入日志', async () => {
    vi.useFakeTimers()
    mocks.synthesize.mockReturnValue(new Promise(() => {}))
    const result = expect(synthesizeSpeech({ text: 'hello' })).rejects.toThrow(/超时/)
    await vi.advanceTimersByTimeAsync(120_000)
    await result
    expect(mocks.error).toHaveBeenCalledWith('tts', expect.stringContaining('合成失败'), expect.stringContaining('超时'))
    expect(mocks.unregister).toHaveBeenCalled()
  })
  it('合成超时读取「设置 → 语音 → 语音输出」里的秒数', async () => {
    vi.useFakeTimers()
    mocks.prefs = { 'fizz.agent.ttsTimeout': '30' }
    mocks.synthesize.mockReturnValue(new Promise(() => {}))
    let settled = false
    const result = synthesizeSpeech({ text: 'hello' }).catch((error: Error) => { settled = true; return error })
    await vi.advanceTimersByTimeAsync(29_000)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    await result
    expect(settled).toBe(true)
  })
  it('连接测试失败也写日志；错误里回显的正文和 URL 凭据会脱敏', async () => {
    mocks.test.mockRejectedValue(new Error('upstream wss://user:secret@host/path?token=abc failed'))
    await expect(testTtsProvider('plugin:edge-tts:edge')).rejects.toThrow(/Edge TTS/)
    const logs = JSON.stringify(mocks.error.mock.calls)
    expect(logs).not.toContain('secret')
    expect(logs).not.toContain('token=abc')
    mocks.synthesize.mockRejectedValue(new Error('upstream echoed private text'))
    await expect(synthesizeSpeech({ text: 'private text' })).rejects.toThrow()
    expect(JSON.stringify(mocks.error.mock.calls)).not.toContain('private text')
  })
})
