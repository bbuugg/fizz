/**
 * 防回归：client.surfaces 的 replacesSettings 清单校验与归一化。
 *
 * replacesSettings 支持 true（整页接管）与字段 id 数组（部分接管）。若数组被错误压成 true
 * 或允许在非 settings 面上使用，会导致插件设置详情里一半的自动表单消失。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPluginManifest } from './loader'

let baseDir = ''

beforeEach(async () => {
  baseDir = await fs.mkdtemp(join(tmpdir(), 'fizz-replaces-settings-'))
})

afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {})
})

async function writeManifest(surface: Record<string, unknown>): Promise<void> {
  const manifest = {
    id: 'demo-settings',
    name: 'Demo Settings',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.ts',
    settings: [{ id: 'token', title: 'Token', type: 'string', secret: true }],
    client: {
      entry: 'client.js',
      surfaces: [{ kind: 'view', title: '设置', ...surface }]
    }
  }
  await fs.writeFile(join(baseDir, 'plugin.json'), JSON.stringify(manifest))
  await fs.writeFile(join(baseDir, 'index.ts'), 'export default { apply() {} }')
  await fs.writeFile(join(baseDir, 'client.js'), '')
}

describe('replacesSettings manifest 校验', () => {
  it('保留 true 与去重后的字段 id 数组；空数组与 false 归一化为不输出', async () => {
    await writeManifest({ id: 's', placement: 'settings', replacesSettings: true })
    expect((await readPluginManifest(baseDir)).manifest.client?.surfaces?.[0]?.replacesSettings).toBe(true)

    await writeManifest({ id: 's', placement: 'settings', replacesSettings: [' token ', 'token', 'mode'] })
    expect((await readPluginManifest(baseDir)).manifest.client?.surfaces?.[0]?.replacesSettings).toEqual(['token', 'mode'])

    await writeManifest({ id: 's', placement: 'settings', replacesSettings: [] })
    expect((await readPluginManifest(baseDir)).manifest.client?.surfaces?.[0]).not.toHaveProperty('replacesSettings')

    await writeManifest({ id: 's', placement: 'tab', replacesSettings: false })
    expect((await readPluginManifest(baseDir)).manifest.client?.surfaces?.[0]).not.toHaveProperty('replacesSettings')
  })

  it('拒绝非布尔非数组、非法元素与非 settings 面上的有效接管', async () => {
    await writeManifest({ id: 's', placement: 'settings', replacesSettings: 'all' })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('replacesSettings')

    await writeManifest({ id: 's', placement: 'settings', replacesSettings: [''] })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('字段 id')

    await writeManifest({ id: 's', placement: 'tab', replacesSettings: true })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('placement: settings')

    await writeManifest({ id: 's', placement: 'tab', replacesSettings: ['token'] })
    await expect(readPluginManifest(baseDir)).rejects.toThrow('placement: settings')
  })
})
