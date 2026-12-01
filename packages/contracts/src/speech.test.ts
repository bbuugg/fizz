/**
 * 语音契约的编解码护栏。
 *
 * 音频帧经 WS 传过来是裸字节，服务端要把它还原成 Float32。这两条必须成立：
 * - 长度不是 4 的整数倍时**明确报错**（而不是悄悄按 2 字节对齐解出一堆噪声）；
 * - 编解码往返无损 —— 一旦有偏移，模型听到的就是一段移了相位的声音。
 */
import { describe, expect, it } from 'vitest'
import { decodeSpeechPcm, encodeSpeechPcm } from './speech'

describe('speech PCM 编解码', () => {
  it('往返无损', () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 0.25])
    const bytes = encodeSpeechPcm(pcm)
    expect(bytes.byteLength).toBe(pcm.byteLength)
    expect(Array.from(decodeSpeechPcm(bytes))).toEqual(Array.from(pcm))
  })

  it('从带偏移的视图编码时只取自己那一段', () => {
    const buffer = new Float32Array([9, 9, 0.1, 0.2]).buffer
    const view = new Float32Array(buffer, 8, 2)
    const decoded = Array.from(decodeSpeechPcm(encodeSpeechPcm(view)))
    expect(decoded).toHaveLength(2)
    // Float32 存 0.1 本身就有误差，按容差比
    expect(decoded[0]).toBeCloseTo(0.1, 6)
    expect(decoded[1]).toBeCloseTo(0.2, 6)
  })

  it('长度不是 4 的倍数时报错（别把噪声当音频送给模型）', () => {
    expect(() => decodeSpeechPcm(new Uint8Array(3))).toThrow(/4 的整数倍/)
  })

  it('非法对齐的字节视图也能解（内部会先拷贝再取 Float32）', () => {
    const source = new Uint8Array([0, 1, 2, 3, 0, 0, 128, 63]) // 偏移 4 字节后是 1.0
    const view = source.subarray(4)
    expect(Array.from(decodeSpeechPcm(view))).toEqual([1])
  })
})
