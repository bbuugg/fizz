/**
 * 语音音频工具：PCM 拼接 + Float32 PCM → 16-bit PCM WAV。
 *
 * 采集端统一送 **16kHz 单声道 Float32**（见 `@fizz/contracts` 的 speech.ts）。
 * 云厂商多数接受 wav / pcm，这里提供一份无依赖的 WAV 编码（44 字节 RIFF 头 + 16bit 小端采样），
 * 插件经 `host.audio.encodeWav(pcm)` 使用，不必各自手写头。
 */
import { SPEECH_SAMPLE_RATE } from '@fizz/contracts'

/** 把多块 PCM 拼成一整段（按到达顺序） */
export function concatPcm(chunks: readonly Float32Array[]): Float32Array {
  if (chunks.length === 0) return new Float32Array(0)
  if (chunks.length === 1) return chunks[0]!
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/**
 * Float32 PCM → 16-bit PCM 单声道 WAV。
 *
 * 采样夹到 [-1, 1] 再量化（不夹会整数回绕成爆音）；RIFF 头按标准 44 字节写。
 */
export function encodeWav(pcm: Float32Array, sampleRate: number = SPEECH_SAMPLE_RATE): Uint8Array {
  const channels = 1
  const bitsPerSample = 16
  const blockAlign = (channels * bitsPerSample) / 8
  const byteRate = sampleRate * blockAlign
  const dataBytes = pcm.length * blockAlign
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitsPerSample, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)

  let offset = 44
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, pcm[i] ?? 0))
    view.setInt16(offset, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true)
    offset += 2
  }
  return new Uint8Array(buffer)
}
