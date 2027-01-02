/** 防回归：消息朗读复用队列时，准备中可取消、后一次替换前一次，停止后迟到的音频不能播放。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { splitSpeechChunks, splitSpeechSentences, TtsPlaybackController, synthesizeTtsAudio, type TtsSpeakOptions } from './tts'

import type { TtsProviderInfo, TtsSynthesizeInput, TtsSynthesizeResult } from '@fizz/plugin/tts'

const provider: TtsProviderInfo = {
  id: 'test', name: 'Test', configured: true, pluginId: 'test', pluginName: 'Test', settings: [],
  capabilities: { streaming: false, formats: ['mp3'], languages: 'auto', maxTextChars: 5000 }
}
const options = (synthesize: TtsSpeakOptions['synthesize']): TtsSpeakOptions => ({
  text: 'hello', providerId: 'test', providers: [provider], synthesize
})

/** 浏览器测试环境没有 Buffer 的假设：这里只把 UTF-8 文本编成 base64 供假合成器返回。 */
const base64Utf8 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')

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
    expect(new TextDecoder().decode(prepared.first.bytes)).toBe('ok')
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
    await vi.waitFor(() => expect(playback.getState()).toBe('speaking'))
    expect(play).toHaveBeenCalledTimes(1)
    expect(createUrl).toHaveBeenCalledTimes(1)
    audios[0]?.onended?.()
    await done
    expect(playback.getState()).toBe('ended')
    expect(pause).toHaveBeenCalled()
    expect(revokeUrl).toHaveBeenCalledWith('blob:prefetched')
  })
})

describe('TTS pause checkpoints', () => {
  it('splits speech text on sentence boundaries and keeps punctuation', () => {
    expect(splitSpeechSentences('第一句。第二句！第三句？')).toEqual(['第一句。', '第二句！', '第三句？'])
    expect(splitSpeechSentences('Hello!!! Next line\nLast')).toEqual(['Hello!!!', 'Next line', 'Last'])
    expect(splitSpeechSentences('Version 3.14 is out. Next.')).toEqual(['Version 3.14 is out.', 'Next.'])
    expect(splitSpeechSentences('   ')).toEqual([])
  })

  it('pauses prepared audio at currentTime and resumes from that second', async () => {
    const audios: Array<{ currentTime: number; onended: (() => void) | null }> = []
    const play = vi.fn(async () => {})
    vi.stubGlobal('Audio', class {
      currentTime = 0
      readyState = 4
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      onplaying: (() => void) | null = null
      constructor(_src: string) { audios.push(this) }
      play = play
      pause = vi.fn()
      removeAttribute = vi.fn()
      load = vi.fn()
      addEventListener = vi.fn()
      removeEventListener = vi.fn()
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:paused')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const playback = new TtsPlaybackController()
    const first = playback.playPrepared({ bytes: new Uint8Array([1]), mime: 'audio/mpeg', providerId: 'test' })
      .catch(error => error)
    await vi.waitFor(() => expect(audios).toHaveLength(1))
    audios[0]!.currentTime = 4.2
    expect(playback.pause()).toEqual({ seconds: 4.2 })
    expect((await first).name).toBe('AbortError')
    expect(playback.getState()).toBe('idle')

    const second = playback.playPrepared(
      { bytes: new Uint8Array([1]), mime: 'audio/mpeg', providerId: 'test' },
      { resume: { seconds: 4.2 } }
    )
    await vi.waitFor(() => expect(audios).toHaveLength(2))
    expect(audios[1]!.currentTime).toBe(4.2)
    audios[1]!.onended?.()
    await second
    expect(play).toHaveBeenCalledTimes(2)
  })

  it('pauses browser speech at current sentence and resumes from that sentence', async () => {
    const utterances: Array<{ text: string; onend: (() => void) | null; onstart: (() => void) | null; onerror: ((event: { error: string }) => void) | null }> = []
    const synth = {
      getVoices: () => [],
      speak: vi.fn((utterance: { text: string }) => { utterances.push(utterance as typeof utterances[number]) }),
      cancel: vi.fn()
    }
    vi.stubGlobal('window', { speechSynthesis: synth })
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      text: string
      voice: unknown = null
      lang = ''
      rate = 1
      pitch = 1
      volume = 1
      onstart: (() => void) | null = null
      onend: (() => void) | null = null
      onerror: ((event: { error: string }) => void) | null = null
      constructor(text: string) { this.text = text }
    })
    const playback = new TtsPlaybackController()
    const base = { providerId: 'browser', providers: [], synthesize: vi.fn() }
    const first = playback.speak({ ...base, text: '第一句。第二句！第三句？' }).catch(error => error)
    expect(utterances.map(item => item.text)).toEqual(['第一句。'])
    expect(playback.pause()).toEqual({ sentenceIndex: 0 })
    expect((await first).name).toBe('AbortError')

    const resumed = playback.speak({
      ...base, text: '第一句。第二句！第三句？', resume: { sentenceIndex: 1 }
    })
    expect(utterances[1]?.text).toBe('第二句！')
    utterances[1]!.onend?.()
    expect(utterances[2]?.text).toBe('第三句？')
    utterances[2]!.onend?.()
    await resumed
    expect(playback.getState()).toBe('ended')
  })
})

function abortErrorForTest(): DOMException {
  return new DOMException('aborted', 'AbortError')
}

describe('TTS long text segmentation', () => {
  it('keeps short text as one chunk and groups sentences up to the limit', () => {
    expect(splitSpeechChunks('短文本。')).toEqual(['短文本。'])
    expect(splitSpeechChunks('第一句。第二句。第三句。', 8)).toEqual(['第一句。第二句。', '第三句。'])
  })

  it('splits overlong sentences at clause punctuation and hard-cuts unbroken text', () => {
    const text = '这是一个很长的句子，里面有逗号分隔，还有更多内容，需要拆开才能合成。'
    const chunks = splitSpeechChunks(text, 10)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 10)).toBe(true)
    expect(chunks.join('')).toBe(text)
    const unbroken = splitSpeechChunks('一'.repeat(25), 10)
    expect(unbroken.map((chunk) => chunk.length)).toEqual([10, 10, 5])
  })

  it('respects a smaller provider maxTextChars when splitting and caches synthesized chunks', async () => {
    const calls: string[] = []
    const smallProvider: TtsProviderInfo = {
      ...provider,
      id: 'small',
      capabilities: { ...provider.capabilities, maxTextChars: 7 }
    }
    const prepared = await synthesizeTtsAudio({
      text: '一二三四五六。七八九十十一。',
      providerId: 'small',
      providers: [smallProvider],
      synthesize: async (input) => {
        calls.push(input.text)
        return {
          providerId: 'small', providerName: 'Small', format: 'mp3',
          audioBase64: base64Utf8(input.text), mime: 'audio/mpeg'
        }
      }
    })
    expect(prepared.segments).toEqual(['一二三四五六。', '七八九十十一。'])
    expect(calls).toEqual(['一二三四五六。'])
    await prepared.chunkAt(1, new AbortController().signal)
    expect(calls).toEqual(['一二三四五六。', '七八九十十一。'])
    // 再次请求同一段命中缓存，不重复合成
    await prepared.chunkAt(1, new AbortController().signal)
    expect(calls).toHaveLength(2)
  })

  it('plays chunks in order and prefetches the next chunk while the current one plays', async () => {
    const audios: Array<{
      currentTime: number
      readyState: number
      onplaying: (() => void) | null
      onended: (() => void) | null
    }> = []
    vi.stubGlobal('Audio', class {
      currentTime = 0
      readyState = 4
      onplaying: (() => void) | null = null
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_src: string) { audios.push(this) }
      play = vi.fn(async () => {})
      pause = vi.fn()
      removeAttribute = vi.fn()
      load = vi.fn()
      addEventListener = vi.fn()
      removeEventListener = vi.fn()
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chunk')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const calls: string[] = []
    const smallProvider: TtsProviderInfo = {
      ...provider,
      id: 'small',
      capabilities: { ...provider.capabilities, maxTextChars: 7 }
    }
    const playback = new TtsPlaybackController()
    const done = playback.speak({
      text: '一二三四五六。七八九十十一。',
      providerId: 'small',
      providers: [smallProvider],
      synthesize: async (input) => {
        calls.push(input.text)
        return {
          providerId: 'small', providerName: 'Small', format: 'mp3',
          audioBase64: base64Utf8(input.text), mime: 'audio/mpeg'
        }
      }
    })
    await vi.waitFor(() => expect(audios.length).toBe(1))
    // 第一段在播时第二段已经开始预取
    await vi.waitFor(() => expect(calls).toEqual(['一二三四五六。', '七八九十十一。']))
    audios[0]!.onplaying?.()
    expect(playback.getState()).toBe('speaking')
    audios[0]!.onended?.()
    await vi.waitFor(() => expect(audios.length).toBe(2))
    audios[1]!.onplaying?.()
    audios[1]!.onended?.()
    await done
    expect(playback.getState()).toBe('ended')
  })

  it('断点续播直接从目标分段开始合成，不先合成第 0 段', async () => {
    const calls: string[] = []
    const smallProvider: TtsProviderInfo = {
      ...provider,
      id: 'small',
      capabilities: { ...provider.capabilities, maxTextChars: 7 }
    }
    const prepared = await synthesizeTtsAudio({
      text: '一二三四五六。七八九十十一。',
      providerId: 'small',
      providers: [smallProvider],
      startChunkIndex: 1,
      synthesize: async (input) => {
        calls.push(input.text)
        return {
          providerId: 'small', providerName: 'Small', format: 'mp3',
          audioBase64: base64Utf8(input.text), mime: 'audio/mpeg'
        }
      }
    })
    expect(calls).toEqual(['七八九十十一。'])
    expect(prepared.firstChunkIndex).toBe(1)
    expect(new TextDecoder().decode(prepared.first.bytes)).toBe('七八九十十一。')

    // 通过 speak 续播同样不会为第 0 段发合成请求
    const audios: Array<{ onended: (() => void) | null }> = []
    vi.stubGlobal('Audio', class {
      currentTime = 0
      readyState = 4
      onplaying: (() => void) | null = null
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_src: string) { audios.push(this) }
      play = vi.fn(async () => {})
      pause = vi.fn()
      removeAttribute = vi.fn()
      load = vi.fn()
      addEventListener = vi.fn()
      removeEventListener = vi.fn()
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:resume')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const speakCalls: string[] = []
    const playback = new TtsPlaybackController()
    const done = playback.speak({
      text: '一二三四五六。七八九十十一。',
      providerId: 'small',
      providers: [smallProvider],
      resume: { chunkIndex: 1, seconds: 0 },
      synthesize: async (input) => {
        speakCalls.push(input.text)
        return {
          providerId: 'small', providerName: 'Small', format: 'mp3',
          audioBase64: base64Utf8(input.text), mime: 'audio/mpeg'
        }
      }
    })
    await vi.waitFor(() => expect(audios).toHaveLength(1))
    expect(speakCalls).toEqual(['七八九十十一。'])
    audios[0]!.onended?.()
    await done
    expect(playback.getState()).toBe('ended')
  })

  it('pauses and resumes at the chunk boundary', async () => {
    const audios: Array<{
      currentTime: number
      readyState: number
      onplaying: (() => void) | null
      onended: (() => void) | null
    }> = []
    vi.stubGlobal('Audio', class {
      currentTime = 0
      readyState = 4
      onplaying: (() => void) | null = null
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(_src: string) { audios.push(this) }
      play = vi.fn(async () => {})
      pause = vi.fn()
      removeAttribute = vi.fn()
      load = vi.fn()
      addEventListener = vi.fn()
      removeEventListener = vi.fn()
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:chunk')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const smallProvider: TtsProviderInfo = {
      ...provider,
      id: 'small',
      capabilities: { ...provider.capabilities, maxTextChars: 7 }
    }
    const synthesize = async (input: TtsSynthesizeInput): Promise<TtsSynthesizeResult> => ({
      providerId: 'small', providerName: 'Small', format: 'mp3',
      audioBase64: base64Utf8(input.text), mime: 'audio/mpeg'
    })
    const prepared = await synthesizeTtsAudio({
      text: '一二三四五六。七八九十十一。',
      providerId: 'small',
      providers: [smallProvider],
      synthesize
    })
    const playback = new TtsPlaybackController()
    const first = playback.playPrepared(prepared).catch((error) => error)
    await vi.waitFor(() => expect(audios).toHaveLength(1))
    audios[0]!.currentTime = 1.5
    expect(playback.pause()).toEqual({ seconds: 1.5 })
    expect((await first).name).toBe('AbortError')

    const resumed = playback.playPrepared(prepared, { resume: { chunkIndex: 1, seconds: 2 } })
      .catch((error) => error)
    await vi.waitFor(() => expect(audios.length).toBe(2))
    expect(audios[1]!.currentTime).toBe(2)
    audios[1]!.currentTime = 2.5
    expect(playback.pause()).toEqual({ chunkIndex: 1, seconds: 2.5 })
    expect((await resumed).name).toBe('AbortError')

    const final = playback.playPrepared(prepared, { resume: { chunkIndex: 1, seconds: 2.5 } })
    await vi.waitFor(() => expect(audios.length).toBe(3))
    expect(audios[2]!.currentTime).toBe(2.5)
    audios[2]!.onended?.()
    await final
    expect(playback.getState()).toBe('ended')
  })
})
