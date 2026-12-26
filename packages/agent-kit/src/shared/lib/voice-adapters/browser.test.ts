/**
 * 浏览器识别适配器：取消语义 / 启动看门狗 / 静音超时 / 自动续听。
 * 只用假识别器与假定时器，不访问真实麦克风。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBrowserVoiceAdapter } from './browser'

interface FakeRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onaudiostart: ((event?: unknown) => void) | null
  onspeechstart: ((event?: unknown) => void) | null
  onresult: ((event: unknown) => void) | null
  onend: ((event?: unknown) => void) | null
  onerror: ((event: { error: string }) => void) | null
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
}

function installFakeRecognition(userAgent = 'Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36') {
  const rec: FakeRecognition = {
    continuous: false,
    interimResults: false,
    lang: '',
    onaudiostart: null,
    onspeechstart: null,
    onresult: null,
    onend: null,
    onerror: null,
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn()
  }
  vi.stubGlobal('window', {
    SpeechRecognition: class {
      constructor() {
        return rec
      }
    },
    setTimeout,
    clearTimeout
  })
  vi.stubGlobal('navigator', {
    language: 'zh-CN',
    userAgent,
    permissions: { query: vi.fn().mockRejectedValue(new Error('unsupported')) }
  })
  return rec
}

function resultEvent(transcript: string, isFinal: boolean) {
  const result = [{ transcript, confidence: 1 }]
  return {
    resultIndex: 0,
    results: [Object.assign(result, { isFinal })]
  }
}

function makeCallbacks() {
  return {
    onInterim: vi.fn(),
    onTranscript: vi.fn(),
    onError: vi.fn(),
    onUnavailable: vi.fn(),
    onEnd: vi.fn()
  }
}

describe('browser voice adapter', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('Electron 渲染进程即使暴露 webkitSpeechRecognition 也判为不支持', () => {
    installFakeRecognition('Mozilla/5.0 Chrome/140.0.0.0 Safari/537.36 Electron/44.9.3')
    const adapter = createBrowserVoiceAdapter()
    expect(adapter.isSupported()).toBe(false)
    expect(adapter.start({}, makeCallbacks())).toBeNull()
  })

  it('最终结果回调；取消后不回填迟到文本、不续听，再次开启仍可用', () => {
    vi.useFakeTimers()
    const rec = installFakeRecognition()
    const adapter = createBrowserVoiceAdapter()
    expect(adapter.isSupported()).toBe(true)

    const callbacks = makeCallbacks()
    const session = adapter.start({}, callbacks)
    expect(session).not.toBeNull()
    expect(rec.start).toHaveBeenCalledOnce()

    rec.onresult?.(resultEvent('语音文本', true))
    expect(callbacks.onTranscript).toHaveBeenCalledWith('语音文本')

    session!.cancel()
    expect(rec.abort).toHaveBeenCalledOnce()
    expect(callbacks.onEnd).toHaveBeenCalledOnce()

    // 取消后迟到的结果 / onend 都不能再回调或触发续听
    rec.onresult?.(resultEvent('迟到', true))
    rec.onend?.()
    vi.runAllTimers()
    expect(rec.start).toHaveBeenCalledOnce()
    expect(callbacks.onTranscript).toHaveBeenCalledOnce()
    expect(callbacks.onUnavailable).not.toHaveBeenCalled()

    // 重新开始一次会话（同一个适配器复用）
    const again = adapter.start({}, callbacks)
    expect(again).not.toBeNull()
    expect(rec.start).toHaveBeenCalledTimes(2)
    again!.cancel()
  })

  it('启动看门狗：6 秒内没有任何引擎事件 → onUnavailable + 收尾', async () => {
    vi.useFakeTimers()
    const rec = installFakeRecognition()
    const adapter = createBrowserVoiceAdapter()
    const callbacks = makeCallbacks()
    adapter.start({}, callbacks)

    await vi.advanceTimersByTimeAsync(6000)
    expect(callbacks.onUnavailable).toHaveBeenCalledOnce()
    expect(rec.abort).toHaveBeenCalledOnce()
    expect(callbacks.onEnd).toHaveBeenCalledOnce()
  })

  it('静音超时到点：主动停止并收尾，不再续听', () => {
    vi.useFakeTimers()
    const rec = installFakeRecognition()
    const adapter = createBrowserVoiceAdapter()
    const callbacks = makeCallbacks()
    adapter.start({ silenceTimeoutMs: 1000 }, callbacks)

    rec.onaudiostart?.()
    vi.advanceTimersByTime(1000)
    expect(rec.stop).toHaveBeenCalledOnce()
    expect(callbacks.onEnd).not.toHaveBeenCalled()
    rec.onresult?.(resultEvent('静音后的最后一句', true))
    expect(callbacks.onTranscript).toHaveBeenCalledWith('静音后的最后一句')
    rec.onend?.()
    expect(callbacks.onEnd).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(500)
    expect(rec.start).toHaveBeenCalledOnce()
  })

  it('非主动 onend 会自动续听（半句被端点检测掐断）', () => {
    vi.useFakeTimers()
    const rec = installFakeRecognition()
    const adapter = createBrowserVoiceAdapter()
    const callbacks = makeCallbacks()
    const session = adapter.start({}, callbacks)

    rec.onaudiostart?.()
    rec.onend?.()
    vi.advanceTimersByTime(120)
    expect(rec.start).toHaveBeenCalledTimes(2)
    expect(callbacks.onEnd).not.toHaveBeenCalled()
    session!.cancel()
  })

  it('致命错误（无权限）不再续听，并给出原因', () => {
    vi.useFakeTimers()
    const rec = installFakeRecognition()
    const adapter = createBrowserVoiceAdapter()
    const callbacks = makeCallbacks()
    adapter.start({}, callbacks)

    rec.onerror?.({ error: 'not-allowed' })
    expect(callbacks.onError).toHaveBeenCalledWith(
      '麦克风权限被拒绝：请在系统 / 浏览器的站点设置里允许后重试'
    )
    expect(callbacks.onEnd).toHaveBeenCalledOnce()
    rec.onend?.()
    vi.advanceTimersByTime(500)
    expect(rec.start).toHaveBeenCalledOnce()
  })

  it('不支持的环境 isSupported=false 且 start 返回 null', () => {
    vi.stubGlobal('window', {})
    const adapter = createBrowserVoiceAdapter()
    expect(adapter.isSupported()).toBe(false)
    expect(adapter.start({}, makeCallbacks())).toBeNull()
  })
})
