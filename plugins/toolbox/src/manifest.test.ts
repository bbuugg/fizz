// 防回归：命令协议合法不代表完整插件清单合法；插件库扫描不能静默漏掉工具箱。
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readPluginManifest, scanPluginRoot } from '../../../packages/plugin/src/loader'

describe('toolbox discovery', () => {
  it('完整清单能被宿主读取', async () => {
    const dir = fileURLToPath(new URL('../', import.meta.url))
    const result = await readPluginManifest(dir)
    expect(result.manifest.id).toBe('toolbox')
    expect(result.clientFile).toBeTruthy()
  })
  it('扫描仓库插件库时能发现工具箱', async () => {
    const dir = fileURLToPath(new URL('../../', import.meta.url))
    const candidates = await scanPluginRoot({ source: 'catalog', dir })
    expect(candidates.some(candidate => candidate.id === 'toolbox')).toBe(true)
  })
})
