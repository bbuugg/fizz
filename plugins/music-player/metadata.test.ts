/** 防止可选标签解析越界、错读多字节字段，或把非音频数据当作轨道信息。 */
import { describe, expect, it } from 'vitest'
import { readTags } from './metadata'

const ascii = (s: string) => [...new TextEncoder().encode(s)]

describe('音频头信息', () => {
  it('读取 ID3v2.4 的 UTF-8 标题，忽略截断帧', () => {
    const bytes = Uint8Array.from([
      ...ascii('ID3'), 4, 0, 0, 0, 0, 0, 27,
      ...ascii('TIT2'), 0, 0, 0, 7, 0, 0, 3, ...ascii('录音'),
      ...ascii('TPE1'), 0, 0, 0, 4, 0, 0
    ])
    expect(readTags(bytes)).toEqual({ title: '录音' })
  })

  it('跳过 WAV 的奇数字节填充块，按小端解析 fmt', () => {
    const bytes = Uint8Array.from([
      ...ascii('RIFF'), 38, 0, 0, 0, ...ascii('WAVEJUNK'), 1, 0, 0, 0, 1, 0,
      ...ascii('fmt '), 16, 0, 0, 0, 1, 0, 2, 0, 128, 187, 0, 0, 0, 238, 2, 0, 4, 0, 16, 0
    ])
    expect(readTags(bytes)).toEqual({ sampleRate: 48000, channels: 2, bits: 16 })
  })

  it('解析 FLAC STREAMINFO 的跨字节采样率、声道和位深', () => {
    const bytes = new Uint8Array(42)
    bytes.set([...ascii('fLaC'), 128, 0, 0, 34])
    bytes.set([0x0a, 0xc4, 0x43, 0x70], 18)
    expect(readTags(bytes)).toEqual({ sampleRate: 44100, channels: 2, bits: 24 })
  })

  it('忽略截断的文件头', () => {
    expect(readTags(Uint8Array.from(ascii('ID3')))).toEqual({})
  })
})
