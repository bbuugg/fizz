/**
 * 这些用例在防什么回归：
 * 插件依赖按 npm 语义只认插件目录 `package.json`：`dependencies` 是服务端运行期依赖，
 * `devDependencies` 是前端构建期依赖（不进入 manifest.dependencies，也不会被
 * `npm install --omit=dev` 安装）；`plugin.json` 不再接受 `dependencies` 字段。
 * `package.json` 的 dependencies 同样必须遵守宿主包黑名单，否则插件能借它把
 * `@fizz/plugin` 或 `zod` 再装一份导致 `ctx` 分裂。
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

describe('readPluginManifest 的依赖来源（只认 package.json）', () => {
  it('package.json 的 dependencies 写进 manifest.dependencies', async () => {
    const dir = await makePlugin(
      {},
      { private: true, dependencies: { 'tencentcloud-sdk-nodejs-asr': '^4.1.365' } }
    )
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toEqual({ 'tencentcloud-sdk-nodejs-asr': '^4.1.365' })
  })

  it('devDependencies（前端构建依赖）不进入 manifest.dependencies', async () => {
    const dir = await makePlugin(
      {},
      {
        private: true,
        dependencies: { shared: '^3.0.0' },
        devDependencies: { 'react-activity-calendar': '^3.2.7', typescript: '^5.0.0' }
      }
    )
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toEqual({ shared: '^3.0.0' })
  })

  it('只有 devDependencies 时不产生 dependencies 字段', async () => {
    const dir = await makePlugin({}, { private: true, devDependencies: { three: '^0.188.0' } })
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toBeUndefined()
  })

  it('两处都没有声明时不产生空 dependencies 字段', async () => {
    const dir = await makePlugin({}, { private: true, scripts: { build: 'vite build' } })
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.dependencies).toBeUndefined()
  })

  it('plugin.json 仍写 dependencies 时明确报错（不再合并）', async () => {
    const dir = await makePlugin(
      { dependencies: { shared: '^1.0.0' } },
      { private: true, dependencies: { shared: '^3.0.0' } }
    )
    await expect(readPluginManifest(dir)).rejects.toThrow(/plugin\.json 不再支持 dependencies/)
  })

  it('package.json 禁止 @fizz/* 与宿主 alias 包（zod / ai）', async () => {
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
