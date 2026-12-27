/** 防止核心白名单失效导致路径穿越，或随包核心 / 构建报告漏打包。 */
import { describe, expect, it } from 'vitest'
import { loadCoreAssets } from './core-assets'
import { SYSTEMS } from '../systems'

describe('core assets', () => {
  it('loads the vendored 7z core and build report for every supported system', async () => {
    for (const def of SYSTEMS.filter(item => item.kind === 'emulatorjs')) {
      const asset = await loadCoreAssets(def.id)
      expect(asset.core).toBe(def.core)
      expect(JSON.parse(asset.report).core).toBe(def.core)
      const bytes = Buffer.from(asset.base64, 'base64')
      expect(bytes.subarray(0, 6).toString('hex')).toBe('377abcaf271c')
      expect(bytes.length).toBeGreaterThan(100_000)
    }
  })
  it('rejects unknown or malformed system ids before touching the filesystem', async () => {
    for (const value of ['', 'dos', 'flash', 'j2me', 'psx', '../fceumm', null, undefined, 123]) {
      await expect(loadCoreAssets(value)).rejects.toThrow('不支持的模拟器平台')
    }
  })
  it('caches loaded core assets per system', async () => {
    const a = await loadCoreAssets('nes')
    const b = await loadCoreAssets('nes')
    expect(b).toBe(a)
  })
})
