/** 防回归：用户在服务端 provider ready 前松开快捷键时，缓存音频必须先于 stop 发出。 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  socket: null as null | {
    sent: Array<string | Uint8Array>
    onMessage: (callback: (data: unknown, binary: boolean) => void) => void
    onClose: (callback: (reason: string) => void) => void
    disconnected?: (reason: string) => void
    message?: (data: unknown, binary: boolean) => void
    send: (data: string | Uint8Array) => void
    close: () => void
  },
  captureOptions: null as null | { onChunk: (pcm: Float32Array) => void; onEnded?: () => void },
  captureStop: vi.fn()
}))

vi.mock('@fizz/agent-client/web-host', () => ({
  openSpeechSocket: () => {
    const socket: NonNullable<typeof mock.socket> = {
      sent: [] as Array<string | Uint8Array>,
      onMessage(callback: (data: unknown, binary: boolean) => void) { socket.message = callback },
      onClose(callback) { socket.disconnected = callback },
      send(data: string | Uint8Array) { socket.sent.push(data) },
      close: vi.fn()
    }
    mock.socket = socket
    return socket
  }
}))
vi.mock('../pcm-capture', () => ({
  startPcmCapture: async (options: typeof mock.captureOptions) => {
    mock.captureOptions = options
    return { stop: mock.captureStop }
  }
}))

import { createServerVoiceAdapter } from './server'

describe('server voice adapter stop before ready', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
    mock.socket = null
    mock.captureOptions = null
  })

  it('flushes buffered PCM before sending stop when ready arrives after release', async () => {
    vi.stubGlobal('window', globalThis)
    const callbacks = { onListening: vi.fn(), onProcessing: vi.fn(), onInterim: vi.fn(), onTranscript: vi.fn(), onError: vi.fn(), onUnavailable: vi.fn(), onEnd: vi.fn() }
    const session = createServerVoiceAdapter('provider').start({}, callbacks)
    await Promise.resolve()
    const pcm = new Float32Array([0.1, 0.2])
    mock.captureOptions!.onChunk(pcm)
    session!.stop()

    expect(mock.captureStop).toHaveBeenCalledOnce()
    expect(mock.socket!.sent).toHaveLength(1)
    mock.socket!.message?.(JSON.stringify({ type: 'ready' }), false)

    expect(mock.socket!.sent).toHaveLength(3)
    expect(mock.socket!.sent[1]).toBeInstanceOf(Uint8Array)
    expect(mock.socket!.sent[2]).toBe(JSON.stringify({ type: 'stop' }))
    expect(callbacks.onListening).toHaveBeenCalledOnce()
    expect(callbacks.onProcessing).toHaveBeenCalledOnce()
    expect(callbacks.onEnd).not.toHaveBeenCalled()
    mock.socket!.message?.(JSON.stringify({ type: 'final', text: '关麦后返回' }), false)
    expect(callbacks.onTranscript).toHaveBeenCalledWith('关麦后返回')
    expect(callbacks.onEnd).toHaveBeenCalledOnce()
  })

  it('采集设备自动停麦后连接中断，应立即结束等待并报告错误', async () => {
    vi.stubGlobal('window', globalThis)
    const callbacks = { onProcessing: vi.fn(), onInterim: vi.fn(), onTranscript: vi.fn(), onError: vi.fn(), onEnd: vi.fn() }
    createServerVoiceAdapter('provider').start({}, callbacks)
    await Promise.resolve()
    mock.captureOptions!.onEnded?.()
    expect(callbacks.onProcessing).toHaveBeenCalledOnce()
    mock.socket!.disconnected?.('连接中断')
    expect(callbacks.onError).toHaveBeenCalledWith('连接中断')
    expect(callbacks.onEnd).toHaveBeenCalledOnce()
  })
})
