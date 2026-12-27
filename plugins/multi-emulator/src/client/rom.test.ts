/** 防止非法/过大文件进入渲染进程的 ROM 读取流程，并保证平台推断不把压缩包错认成某一平台。 */
import { describe, expect, it } from 'vitest'
import { base64ToBytes, bytesToBase64, validateRomFile } from './rom'
import { resolveRomSystem } from '../systems'

describe('resolveRomSystem', () => {
  it('按唯一扩展名推断平台，压缩包与未知扩展名回落到选定平台', () => {
    expect(resolveRomSystem('game.nes')).toBe('nes')
    expect(resolveRomSystem('game.SFC')).toBe('snes')
    expect(resolveRomSystem('game.gba')).toBe('gba')
    expect(resolveRomSystem('game.gbc')).toBe('gb')
    expect(resolveRomSystem('game.md')).toBe('segaMD')
    expect(resolveRomSystem('game.bin')).toBe('segaMD')
    expect(resolveRomSystem('pack.zip', 'gba')).toBe('gba')
    expect(resolveRomSystem('pack.7z', 'arcade')).toBe('arcade')
    expect(resolveRomSystem('pack.zip', 'dos')).toBe('dos')
    expect(resolveRomSystem('game.jsdos', 'nes')).toBe('dos')
    expect(resolveRomSystem('movie.swf', 'nes')).toBe('flash')
    expect(resolveRomSystem('app.jar', 'nes')).toBe('j2me')
    expect(resolveRomSystem('unknown.xyz', 'snes')).toBe('snes')
  })
})

describe('validateRomFile', () => {
  it('允许各平台常见扩展名与压缩包，不区分扩展名大小写', () => {
    const samples: Array<[string, Parameters<typeof validateRomFile>[1]]> = [
      ['game.nes', 'nes'], ['game.UNF', 'nes'], ['game.zip', 'nes'],
      ['game.sfc', 'snes'], ['game.smc', 'snes'],
      ['game.gba', 'gba'],
      ['game.gb', 'gb'], ['game.gbc', 'gb'],
      ['game.md', 'segaMD'], ['game.gen', 'segaMD'], ['game.smd', 'segaMD'], ['game.bin', 'segaMD'],
      ['pack.zip', 'arcade'], ['pack.7z', 'arcade'],
      ['doom.zip', 'dos'], ['bundle.jsdos', 'dos'], ['movie.swf', 'flash'], ['app.JAR', 'j2me']
    ]
    for (const [name, system] of samples) {
      expect(validateRomFile({ name, size: 1024 }, system)).toBeNull()
    }
  })
  it('跨分块完整往返 JSON/base64，保留所有二进制字节', () => {
    const bytes = new Uint8Array(65539)
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256
    const encoded = bytesToBase64(bytes.buffer)
    expect(encoded).toBe(Buffer.from(bytes).toString('base64'))
    expect(new Uint8Array(base64ToBytes(encoded))).toEqual(bytes)
  })
  it('拒绝错误扩展名、与所选平台不符的格式、空文件和超大文件', () => {
    expect(validateRomFile({ name: 'game.exe', size: 10 })).toBe('不支持的文件格式')
    expect(validateRomFile({ name: 'game.gba', size: 10 }, 'snes')).toBe('不支持的文件格式')
    expect(validateRomFile({ name: 'game.nes', size: 0 }, 'nes')).toBe('读取 ROM 失败')
    expect(validateRomFile({ name: 'game.zip', size: 32 * 1024 * 1024 + 1 }, 'nes')).toBe('ROM 文件过大')
  })
})
