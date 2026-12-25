/**
 * 这些用例在防什么回归：
 * 非扁平方案里服务端依赖允许同时写在 `plugin.json` 和插件目录 `package.json` 中，
 * 两者必须正确合并；`package.json` 也必须遵守与 `plugin.json` 相同的宿主包黑名单，
 * 否则插件能借 `package.json` 把 `@fizz/plugin` 或 `zod` 再装一份导致 `ctx` 分裂。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readPluginManifest } from './loader'

let baseDir = ''

beforeEach(async () => {
  baseDir = await fs.mkdtemp(join(tmpdir(), 'fizz-deps-manifest-'))
})

afterEach(async () => {
  await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {})
})

async function makePlugin(
  manifestExtra: Record<string, unknown> = {},
  packageJson?: Record<string, unknown>
): Promise<string> {
  const dir = join(baseDir, `p-${Math.random().toString(36).slice(2, 8)}`)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(join(dir, 'index.ts'), 'export default {}\n')
  const manifest = {
    id: 'demo-plugin',
    name: 'Demo',
    version: '1.0.0',
    apiVersion: 1,
    entry: 'index.ts',
    ...manifestExtra
  }
  await fs.writeFile(join(dir, 'plugin.json'), JSON.stringify(manifest))
  if (packageJson) {
    await fs.writeFile(join(dir, 'package.json'), JSON.stringify(packageJson))
  }
  return dir
}

describe('readPluginManifest 的 dependencies 合并（plugin.json + package.json）', () => {
  it('合并两处声明，同名包以 package.json 的版本区间为准', async () => {
    const dir = await makePlugin(
      { dependencies: { shared: '^1.0.0', 'only-manifest': '^2.0.0' } },
      { private: true, dependencies: { shared: '^3.0.0', 'only-pkg': '~4.1.0' }, devDependencies: { typescript: '^5.0.0' } }
    )
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toEqual({
      shared: '^3.0.0',
      'only-manifest': '^2.0.0',
      'only-pkg': '~4.1.0'
    })
  })

  it('只有 package.json 声明 dependencies 时也会写进 manifest.dependencies', async () => {
    const dir = await makePlugin({}, { private: true, dependencies: { 'tencentcloud-sdk-nodejs-asr': '^4.1.365' } })
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toEqual({ 'tencentcloud-sdk-nodejs-asr': '^4.1.365' })
  })

  it('两处都没有声明时不产生空 dependencies 字段', async () => {
    const dir = await makePlugin({}, { private: true, scripts: { build: 'vite build' } })
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toBeUndefined()
  })

  it('package.json 同样禁止 @fizz/* 与宿主 alias 包（zod / ai）', async () => {
    await expect(makePlugin({}, { dependencies: { '@fizz/plugin': '^1.0.0' } }).then((d) => readPluginManifest(d))).rejects.toThrow(
      /package\.json.*@fizz\/plugin/
    )
    await expect(makePlugin({}, { dependencies: { zod: '^3.23.0' } }).then((d) => readPluginManifest(d))).rejects.toThrow(
      /package\.json.*zod/
    )
  })

  it('package.json 不是合法 JSON 时给出明确报错', async () => {
    const dir = await makePlugin()
    await fs.writeFile(join(dir, 'package.json'), '{ broken')
    await expect(readPluginManifest(dir)).rejects.toThrow('package.json 不是合法 JSON')
  })
})
