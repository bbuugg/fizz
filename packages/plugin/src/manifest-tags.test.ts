/**
 * 防回归：`plugin.json` 的 `tags` 在发现期校验并规范化（去空白、去重），
 * 非法形状在发现期报错，而不是静默丢弃让设置页分组失效。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPluginManifest } from './loader'

let baseDir = ''

beforeEach(async () => {
  baseDir = await fs.mkdtemp(join(tmpdir(), 'fizz-manifest-tags-'))
})

afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {})
})

async function writePlugin(tags: unknown): Promise<void> {
  const manifest = {
    id: 'tags-demo',
    name: '标签演示',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.ts',
    ...(tags !== undefined ? { tags } : {})
  }
  await fs.writeFile(join(baseDir, 'plugin.json'), JSON.stringify(manifest))
  await fs.writeFile(join(baseDir, 'index.ts'), 'export default { apply() {} }')
}

describe('manifest.tags 校验', () => {
  it('接受标签数组并去空白、按大小写不敏感去重', async () => {
    await writePlugin([' 效率 ', '工具', '效率', 'AI', 'ai'])
    const { manifest } = await readPluginManifest(baseDir)
    expect(manifest.tags).toEqual(['效率', '工具', 'AI'])
  })

  it('未声明或空数组时不输出 tags 字段', async () => {
    await writePlugin(undefined)
    expect((await readPluginManifest(baseDir)).manifest.tags).toBeUndefined()
    await writePlugin([])
    expect((await readPluginManifest(baseDir)).manifest.tags).toBeUndefined()
  })

  it('拒绝非数组、非字符串项、空标签、过长标签与超量标签', async () => {
    await writePlugin('效率')
    await expect(readPluginManifest(baseDir)).rejects.toThrow('字符串数组')
    await writePlugin([42])
    await expect(readPluginManifest(baseDir)).rejects.toThrow('必须是字符串')
    await writePlugin(['  '])
    await expect(readPluginManifest(baseDir)).rejects.toThrow('空标签')
    await writePlugin(['x'.repeat(25)])
    await expect(readPluginManifest(baseDir)).rejects.toThrow('太长')
    await writePlugin(Array.from({ length: 17 }, (_, i) => `t${i}`))
    await expect(readPluginManifest(baseDir)).rejects.toThrow('最多 16')
  })
})
