/** 防止非法/过大文件进入渲染进程的 ROM 读取流程。 */
import { describe, expect, it } from 'vitest'
import { base64ToBytes, bytesToBase64, validateRomFile } from './rom'

describe('validateRomFile', () => {
  it('允许 NES、UNF 和 ZIP，不区分扩展名大小写', () => {
    for (const name of ['game.nes', 'game.UNF', 'game.zip']) {
      expect(validateRomFile({ name, size: 1024 })).toBeNull()
    }
  })
  it('跨分块完整往返 JSON/base64，保留所有二进制字节', () => {
    const bytes = new Uint8Array(65539)
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256
    const encoded = bytesToBase64(bytes.buffer)
    expect(encoded).toBe(Buffer.from(bytes).toString('base64'))
    expect(new Uint8Array(base64ToBytes(encoded))).toEqual(bytes)
  })
  it('拒绝错误扩展名、空文件和超大文件', () => {
    expect(validateRomFile({ name: 'game.exe', size: 10 })).toBe('只支持 .nes / .unf / .zip 文件')
    expect(validateRomFile({ name: 'game.nes', size: 0 })).toBe('读取 ROM 失败')
    expect(validateRomFile({ name: 'game.zip', size: 32 * 1024 * 1024 + 1 })).toBe('ROM 文件过大')
  })
})
