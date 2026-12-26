/** 防回归：消息朗读复用队列时，准备中可取消、后一次替换前一次，停止后迟到的音频不能播放。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TtsPlaybackController, synthesizeTtsAudio, type TtsSpeakOptions } from './tts'

import type { TtsProviderInfo, TtsSynthesizeResult } from '@fizz/contracts'

const provider: TtsProviderInfo = {
  id: 'test', name: 'Test', configured: true, pluginId: 'test', pluginName: 'Test', settings: [],
  capabilities: { streaming: false, formats: ['mp3'], languages: 'auto', maxTextChars: 5000 }
}
const options = (synthesize: TtsSpeakOptions['synthesize']): TtsSpeakOptions => ({
  text: 'hello', providerId: 'test', providers: [provider], synthesize
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('TTS playback cancellation', () => {
  it('cancels preparation and aborts the synthesis request', async () => {
    const playback = new TtsPlaybackController()
    let signal: AbortSignal | undefined
    const result = playback.speak(options((_input, incoming) => {
      signal = incoming
      return new Promise(() => {})
    })).catch(error => error)
    expect(playback.getState()).toBe('preparing')
    playback.stop()
    expect((await result).name).toBe('AbortError')
    expect(signal?.aborted).toBe(true)
    expect(playback.getState()).toBe('idle')
  })

  it('replaces the previous message without cancelling the next message', async () => {
    const playback = new TtsPlaybackController()
    const first = playback.speak(options(() => new Promise(() => {}))).catch(error => error)
    const second = playback.speak(options(() => new Promise(() => {}))).catch(error => error)
    expect((await first).name).toBe('AbortError')
    expect(playback.getState()).toBe('preparing')
    playback.stop()
    expect((await second).name).toBe('AbortError')
  })

  it('does not play a synthesis result arriving after cancellation', async () => {
    const playback = new TtsPlaybackController()
    const audio = vi.fn()
    vi.stubGlobal('Audio', audio)
    let complete!: (value: TtsSynthesizeResult) => void
    const result = playback.speak(options(() => new Promise(resolve => { complete = resolve }))).catch(error => error)
    playback.stop()
    await result
    complete({ providerId: 'test', providerName: 'Test', format: 'mp3', audioBase64: 'YQ==', mime: 'audio/mpeg' })
    await Promise.resolve()
    expect(audio).not.toHaveBeenCalled()
    expect(playback.getState()).toBe('idle')
  })

  it('publishes provider failures and allows another attempt', async () => {
    const playback = new TtsPlaybackController()
    await expect(playback.speak(options(async () => { throw new Error('offline') }))).rejects.toThrow('offline')
    expect(playback.getState()).toBe('error')
    const retry = playback.speak(options(() => new Promise(() => {}))).catch(error => error)
    expect(playback.getState()).toBe('preparing')
    playback.stop()
    expect((await retry).name).toBe('AbortError')
  })
})

describe('TTS prefetch preparation and playback', () => {
  it('synthesizes without touching current playback and aborts cleanly', async () => {
    const playback = new TtsPlaybackController()
    const current = playback.speak(options(() => new Promise(() => {}))).catch(error => error)
    const prepared = await synthesizeTtsAudio({
      text: 'next segment', providerId: 'test', providers: [provider],
      synthesize: async input => ({
        providerId: input.providerId ?? 'test', providerName: 'Test', format: 'mp3',
        audioBase64: btoa('ok'), mime: 'audio/mpeg'
      })
    })
    expect(new TextDecoder().decode(prepared.bytes)).toBe('ok')
    expect(prepared.providerId).toBe('test')
    expect(playback.getState()).toBe('preparing')

    playback.stop()
    expect((await current).name).toBe('AbortError')

    const controller = new AbortController()
    const pending = synthesizeTtsAudio({
      text: 'aborted', providerId: 'test', providers: [provider], signal: controller.signal,
      synthesize: (_input, signal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(abortErrorForTest()))
      })
    }).catch(error => error)
    controller.abort()
    expect((await pending).name).toBe('AbortError')
  })

  it('rejects browser provider for prefetch synthesis', async () => {
    await expect(synthesizeTtsAudio({
      text: 'hi', providerId: 'browser', providers: [provider],
      synthesize: async () => { throw new Error('should not call') }
    })).rejects.toThrow('浏览器语音不支持预合成')
  })

  it('plays prepared audio without re-synthesizing and releases the blob url', async () => {
    const audios: Array<{ onended: (() => void) | null }> = []
    const pause = vi.fn()
    const load = vi.fn()
    const play = vi.fn(async () => {})
    vi.stubGlobal('Audio', class {
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      onplaying: (() => void) | null = null
      constructor(_src: string) {
        audios.push(this)
        queueMicrotask(() => this.onplaying?.())
      }
      play = play
      pause = pause
      removeAttribute = vi.fn()
      load = load
    })
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:prefetched')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const playback = new TtsPlaybackController()
    const done = playback.playPrepared({ bytes: new Uint8Array([1]), mime: 'audio/mpeg', providerId: 'test' })
    await Promise.resolve()
    expect(playback.getState()).toBe('speaking')
    expect(play).toHaveBeenCalledTimes(1)
    expect(createUrl).toHaveBeenCalledTimes(1)
    audios[0]?.onended?.()
    await done
    expect(playback.getState()).toBe('ended')
    expect(pause).toHaveBeenCalled()
    expect(revokeUrl).toHaveBeenCalledWith('blob:prefetched')
  })
})

function abortErrorForTest(): DOMException {
  return new DOMException('aborted', 'AbortError')
}
