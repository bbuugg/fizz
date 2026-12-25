/**
 * 音频工具护栏：WAV 头必须能被标准解析器读回、采样量化要夹紧不溢出。
 */
import { describe, expect, it } from 'vitest'
import { concatPcm, encodeWav } from './audio'

describe('speech audio', () => {
  it('拼接保持顺序与长度', () => {
    const out = concatPcm([new Float32Array([0.1, 0.2]), new Float32Array([0.3])])
    expect(Array.from(out).map((v) => Number(v.toFixed(2)))).toEqual([0.1, 0.2, 0.3])
  })

  it('编码出标准 44 字节 RIFF/WAVE 头', () => {
    const pcm = new Float32Array(1600)
    const wav = encodeWav(pcm, 16_000)
    expect(wav.byteLength).toBe(44 + 1600 * 2)
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    const ascii = (offset: number, len: number): string =>
      String.fromCharCode(...wav.subarray(offset, offset + len))
    expect(ascii(0, 4)).toBe('RIFF')
    expect(ascii(8, 4)).toBe('WAVE')
    expect(ascii(36, 4)).toBe('data')
    expect(view.getUint32(24, true)).toBe(16_000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(3200)
  })

  it('采样夹到 [-1, 1]，不产生回绕', () => {
    const wav = encodeWav(new Float32Array([2, -2, 0]))
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(view.getInt16(44, true)).toBe(32767)
    expect(view.getInt16(46, true)).toBe(-32768)
    expect(view.getInt16(48, true)).toBe(0)
  })
})
