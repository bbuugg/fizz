/** 防回归：plugin.json 的 dataTransfer 声明在发现期解析并校验，方向缺省为 both。 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPluginManifest } from './loader'

let dir = ''

beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'fizz-plugin-transfer-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
})

async function writePlugin(dataTransfer: unknown): Promise<void> {
  await fs.writeFile(join(dir, 'plugin.json'), JSON.stringify({
    id: 'demo',
    name: 'Demo',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.ts',
    dataTransfer
  }))
  await fs.writeFile(join(dir, 'index.ts'), 'export default { apply() {} }')
}

describe('manifest.dataTransfer', () => {
  it('解析声明并缺省方向为 both', async () => {
    await writePlugin([{ id: 'items', title: '条目', description: '说明' }, { id: 'logs', title: '日志', direction: 'export' }])
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dataTransfer).toEqual([
      { id: 'items', title: '条目', description: '说明', direction: 'both' },
      { id: 'logs', title: '日志', direction: 'export' }
    ])
  })

  it('空声明不写入 manifest；非法声明直接拒绝', async () => {
    await writePlugin([])
    expect((await readPluginManifest(dir)).manifest.dataTransfer).toBeUndefined()
    await writePlugin([{ id: 'items', title: '条目', direction: 'upload' }])
    await expect(readPluginManifest(dir)).rejects.toThrow('direction')
  })
})
