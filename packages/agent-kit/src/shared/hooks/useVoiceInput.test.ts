/** 防回归：发送后浏览器语音必须 abort，丢弃迟到的识别文本，且 onend 不能触发自动续听。仅用假识别器与假定时器，不访问真实麦克风。 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({
  useEffect: (effect: () => unknown) => { effect() },
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, vi.fn()]
}))

import { useVoiceInput } from './useVoiceInput'

describe('browser voice cancellation', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('取消后不回填迟到的文本、不自动续听，再次手动开启仍可输入', () => {
    vi.useFakeTimers()
    const recognition = {
      start: vi.fn(), stop: vi.fn(), abort: vi.fn(),
      onresult: (_event: unknown) => undefined,
      onend: () => undefined
    }
    vi.stubGlobal('window', {
      SpeechRecognition: class { constructor() { return recognition } },
      setTimeout
    })
    vi.stubGlobal('navigator', { language: 'zh-CN' })
    const onTranscript = vi.fn()
    const onUnavailable = vi.fn()
    const voice = useVoiceInput({ onTranscript, onUnavailable })
    const result = [{ transcript: '语音文本' }]
    const event = { resultIndex: 0, results: [Object.assign(result, { isFinal: true })] }
    voice.start()
    recognition.onresult(event)
    expect(onTranscript).toHaveBeenCalledOnce()

    voice.cancel()
    expect(recognition.abort).toHaveBeenCalledOnce()
    recognition.onresult(event)
    recognition.onend()
    vi.runAllTimers()
    expect(recognition.start).toHaveBeenCalledOnce()
    expect(onTranscript).toHaveBeenCalledOnce()
    expect(onUnavailable).not.toHaveBeenCalled()

    expect(voice.start()).toBe(true)
    recognition.onresult(event)
    expect(onTranscript).toHaveBeenCalledTimes(2)
    voice.cancel()
  })
})
