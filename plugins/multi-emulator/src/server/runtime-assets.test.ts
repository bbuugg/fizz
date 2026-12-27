/** 防止独立运行时的文件白名单 / 打包内容 / J2ME 完整性在后续改动中悄悄失效。 */
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { loadRuntimeAssets } from './runtime-assets'

const gzipMagic = Buffer.from([0x1f, 0x8b])

describe('runtime assets', () => {
  it('serves the vendored DOS and Flash runtimes with gzip WASM', async () => {
    const dos = await loadRuntimeAssets('dos')
    expect(Object.keys(dos.files).sort()).toEqual(['js-dos.js', 'wdosbox.js', 'wdosbox.wasm.gz'])
    expect(Buffer.from(dos.files['js-dos.js']!, 'base64').toString('utf8')).toContain('Dos')
    expect(Buffer.from(dos.files['wdosbox.wasm.gz']!, 'base64').subarray(0, 2)).toEqual(gzipMagic)

    const flash = await loadRuntimeAssets('flash')
    expect(Object.keys(flash.files).sort()).toEqual(['ruffle.js', 'ruffle_web_bg.wasm.gz'])
    expect(Buffer.from(flash.files['ruffle.js']!, 'base64').toString('utf8')).toContain('RufflePlayer')
    expect(Buffer.from(flash.files['ruffle_web_bg.wasm.gz']!, 'base64').subarray(0, 2)).toEqual(gzipMagic)
  })

  it('serves every hashed J2ME runtime file without missing or tampered entries', async () => {
    const { files } = await loadRuntimeAssets('j2me')
    const manifest = JSON.parse(Buffer.from(files['config/build-version.json']!, 'base64').toString('utf8')) as {
      integrity: Record<string, string>
    }
    expect(Object.keys(manifest.integrity).length).toBeGreaterThan(50)
    for (const [path, expected] of Object.entries(manifest.integrity)) {
      const base64 = files[path]
      expect(typeof base64, path).toBe('string')
      const actual = 'sha256-' + createHash('sha256').update(Buffer.from(base64!, 'base64')).digest('base64')
      expect(actual, path).toBe(expected)
    }
    expect(files['LICENSE']).toBeUndefined()
  })

  it('caches runtime assets and rejects unknown runtime ids', async () => {
    const a = await loadRuntimeAssets('dos')
    const b = await loadRuntimeAssets('dos')
    expect(b).toBe(a)
    for (const value of ['', 'nes', 'psx', '../dos', null, undefined, 123]) {
      await expect(loadRuntimeAssets(value)).rejects.toThrow('不支持的模拟器平台')
    }
  })
})
