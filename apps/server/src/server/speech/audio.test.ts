/**
 * 语音缓冲（`audio.ts`）的行为护栏。
 *
 * 这里防的回归都是「听起来正常、结果错位」的那一类：
 * - 流式重复喂同一段音频 → 出字重复；漏喂 → 吞字；
 * - 非流式切块切在字中间 → 爆音 / 漏字；
 * - VAD 帧序号错位 → 后面所有「留不留」的判断整体偏一位（静音会被当说话送进模型）。
 */
import { describe, expect, it } from 'vitest'
import { createSpeechAudio, SPEECH_FRAME_SAMPLES } from './audio'

const RATE = 16_000

/** 生成一段样本（默认静音） */
function pcm(length: number, value = 0): Float32Array {
  const out = new Float32Array(length)
  out.fill(value)
  return out
}

/** 一帧的时长（采样点） */
const FRAME = SPEECH_FRAME_SAMPLES

describe('createSpeechAudio', () => {
  it('流式：只发新增的音频，不重复吐喂过的部分', () => {
    const audio = createSpeechAudio({
      filterSilence: false,
      streaming: true,
      longForm: false,
      maxAudioMs: 30_000
    })
    audio.append(pcm(500, 0.1))
    expect(audio.take()[0]!.length).toBe(500)
    expect(audio.take()).toHaveLength(0)
    audio.append(pcm(300, 0.1))
    expect(audio.take()[0]!.length).toBe(300)
    // 收尾时把最后不足一块的尾巴也交出去
    audio.append(pcm(100, 0.1))
    const tail = audio.take(true)
    expect(tail.reduce((sum, chunk) => sum + chunk.length, 0)).toBe(100)
  })

  it('长音频模型：整段一次交出去，中途不切块', () => {
    const audio = createSpeechAudio({
      filterSilence: false,
      streaming: false,
      longForm: true,
      maxAudioMs: 30_000
    })
    audio.append(pcm(40 * RATE, 0.2))
    expect(audio.take(false)).toHaveLength(0)
    const chunks = audio.take(true)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]!.length).toBe(40 * RATE)
  })

  it('既非流式也非长音频：按上限切块，且每块都不超过上限', () => {
    const audio = createSpeechAudio({
      filterSilence: false,
      streaming: false,
      longForm: false,
      maxAudioMs: 30_000
    })
    audio.append(pcm(70 * RATE, 0.2))
    const chunks = audio.take(false)
    expect(chunks.length).toBeGreaterThanOrEqual(1)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(30 * RATE)
    const rest = audio.take(true)
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0) +
      rest.reduce((sum, chunk) => sum + chunk.length, 0)
    expect(total).toBe(70 * RATE)
  })

  it('VAD 帧序号错位直接抛错（错位会让后面的判断整体偏一位）', () => {
    const audio = createSpeechAudio({
      filterSilence: true,
      streaming: false,
      longForm: true,
      maxAudioMs: 30_000
    })
    audio.append(pcm(FRAME * 2))
    expect(() => audio.score(1, [0.9])).toThrow(/错位/)
    expect(() => audio.score(0, [0.9])).not.toThrow()
  })

  it('静音帧被滤掉：全静音的一段不产生任何音频', () => {
    const audio = createSpeechAudio({
      filterSilence: true,
      streaming: false,
      longForm: true,
      maxAudioMs: 30_000
    })
    const frames = 40
    audio.append(pcm(FRAME * frames, 0))
    audio.score(0, new Array(frames).fill(0.05))
    expect(audio.take(true)).toHaveLength(0)
  })

  it('说话前后的余量保留：有声帧及其前后 prefill 不会被裁掉', () => {
    const audio = createSpeechAudio({
      filterSilence: true,
      streaming: false,
      longForm: true,
      maxAudioMs: 30_000
    })
    const frames = 120
    audio.append(pcm(FRAME * frames, 0.1))
    // 中间 40 帧（约 1.3 秒）判为有人说话
    const probs = new Array(frames).fill(0.02)
    for (let i = 40; i < 80; i++) probs[i] = 0.9
    audio.score(0, probs)
    const chunks = audio.take(true)
    const kept = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    // 至少保留「说话那 40 帧」，但一定少于整段（静音被去掉了一部分）
    expect(kept).toBeGreaterThanOrEqual(40 * FRAME)
    expect(kept).toBeLessThan(frames * FRAME)
  })

  it('VAD 失效后关掉过滤：后续音频原样送进模型', () => {
    const audio = createSpeechAudio({
      filterSilence: true,
      streaming: false,
      longForm: true,
      maxAudioMs: 30_000
    })
    audio.append(pcm(FRAME * 10, 0.05))
    audio.score(0, new Array(10).fill(0.01))
    audio.disableFilter()
    const chunks = audio.take(true)
    expect(chunks.reduce((sum, chunk) => sum + chunk.length, 0)).toBe(FRAME * 10)
  })

  it('流式 + 过滤：一批保留的帧拼成**一块**交出去（不逐帧喂原生）', () => {
    const audio = createSpeechAudio({
      filterSilence: true,
      streaming: true,
      longForm: false,
      maxAudioMs: 30_000
    })
    const frames = 200
    audio.append(pcm(FRAME * frames, 0.1))
    audio.score(0, new Array(frames).fill(0.9))
    const chunks = audio.take()
    expect(chunks).toHaveLength(1)
    expect(chunks[0]!.length).toBe(FRAME * frames)
    expect(audio.take()).toHaveLength(0)
  })
})
