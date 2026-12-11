/** 防回归：发送消息时取消语音必须释放麦克风，迟到的采集 / 识别回调不能重新开麦或污染下一次输入。仅 mock hook 依赖，不渲染 DOM、不连接服务端。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({
  useEffect: vi.fn(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, vi.fn()]
}))
vi.mock('../lib/speech-status', () => ({
  useSpeechStatus: () => ({ supported: true }),
  isLocalVoiceReady: () => true
}))
vi.mock('../lib/mic-prefs', () => ({ usePreferredMicrophone: () => '' }))
vi.mock('@fizz/agent-client/web-host', () => ({ openSpeechSocket: vi.fn() }))
vi.mock('../lib/pcm-capture', () => ({ startPcmCapture: vi.fn(), pcmLevel: vi.fn() }))

import { openSpeechSocket } from '@fizz/agent-client/web-host'
import type { WorkbenchSocket } from '@fizz/agent-client/host'
import { startPcmCapture } from '../lib/pcm-capture'
import { useLocalVoiceInput } from './useLocalVoiceInput'

function socketMock() {
  let message: (data: string | ArrayBuffer, binary: boolean) => void = () => undefined
  let close: (reason?: string) => void = () => undefined
  const socket = {
    send: vi.fn(),
    close: vi.fn(),
    onMessage: vi.fn((callback: typeof message) => { message = callback }),
    onClose: vi.fn((callback: typeof close) => { close = callback })
  }
  return { socket, message: (text: string) => message(text, false), close: () => close() }
}

describe('local voice cancellation', () => {
  beforeEach(() => vi.clearAllMocks())

  it('普通停止录音仍保留最终识别文本，与发送时取消区分', async () => {
    vi.stubGlobal('window', { setTimeout })
    try {
      const channel = socketMock()
      vi.mocked(openSpeechSocket).mockReturnValue(channel.socket as unknown as WorkbenchSocket)
      const capture = { stop: vi.fn() }
      vi.mocked(startPcmCapture).mockResolvedValue(capture)
      const onTranscript = vi.fn()
      const voice = useLocalVoiceInput({ onTranscript })
      voice.start()
      await Promise.resolve()
      voice.stop()
      expect(capture.stop).toHaveBeenCalledOnce()
      channel.message(JSON.stringify({ type: 'final', text: '完整文本' }))
      expect(onTranscript).toHaveBeenCalledWith('完整文本')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('取消立即释放麦克风和连接，忽略迟到的 final', async () => {
    const channel = socketMock()
    vi.mocked(openSpeechSocket).mockReturnValue(channel.socket as unknown as WorkbenchSocket)
    const capture = { stop: vi.fn() }
    vi.mocked(startPcmCapture).mockResolvedValue(capture)
    const onTranscript = vi.fn()
    const voice = useLocalVoiceInput({ onTranscript })
    voice.start()
    await Promise.resolve()

    voice.cancel()
    expect(capture.stop).toHaveBeenCalledOnce()
    expect(channel.socket.close).toHaveBeenCalledOnce()
    channel.message(JSON.stringify({ type: 'final', text: '发送后迟到的文本' }))
    expect(onTranscript).not.toHaveBeenCalled()
  })

  it('取消后异步就绪的麦克风立即释放，旧连接不干扰新一轮', async () => {
    const old = socketMock()
    const next = socketMock()
    vi.mocked(openSpeechSocket)
      .mockReturnValueOnce(old.socket as unknown as WorkbenchSocket)
      .mockReturnValueOnce(next.socket as unknown as WorkbenchSocket)
    const staleCapture = { stop: vi.fn() }
    const capture = { stop: vi.fn() }
    let resolveCapture!: (value: typeof staleCapture) => void
    vi.mocked(startPcmCapture)
      .mockReturnValueOnce(new Promise((resolve) => { resolveCapture = resolve }))
      .mockResolvedValueOnce(capture)
    const onTranscript = vi.fn()
    const onError = vi.fn()
    const voice = useLocalVoiceInput({ onTranscript, onError })
    voice.start()
    voice.cancel()
    voice.start()
    resolveCapture(staleCapture)
    await Promise.resolve()

    expect(staleCapture.stop).toHaveBeenCalledOnce()
    old.message(JSON.stringify({ type: 'final', text: '旧结果' }))
    old.close()
    expect(onTranscript).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(capture.stop).not.toHaveBeenCalled()
    voice.cancel()
    expect(capture.stop).toHaveBeenCalledOnce()
  })
})
