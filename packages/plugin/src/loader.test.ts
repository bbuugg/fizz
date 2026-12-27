/** 设置项只认 `plugin.json` 的静态 `settings`：列表展示不执行插件代码，停用 / 安全模式也能显示。 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PluginDescriptor } from './types'
import { inspectPluginUi, readPluginManifest, sortPluginCandidates } from './loader'

vi.mock('node:child_process', () => ({ fork: vi.fn(() => { throw new Error('列表不应启动进程') }), spawn: vi.fn() }))
const item = (patch: Partial<PluginDescriptor> = {}): PluginDescriptor => ({
  id: 'broken', name: 'Broken', source: 'user', enabled: true,
  dir: '/not-a-real-plugin', root: '/not-a-real-root', file: '/not-a-real-plugin/index.ts',
  manifest: { id: 'broken', name: 'Broken', version: '1.0.0', apiVersion: 1, entry: 'index.ts' }, ...patch
})
afterEach(() => vi.unstubAllEnvs())

/** 递归收集插件实现源码（跳过 node_modules、隐藏目录与测试文件） */
function pluginSourceTexts(dir: string): string[] {
  const texts: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (
        entry.isFile() &&
        /\.(ts|tsx|js|mjs)$/.test(entry.name) &&
        !/\.test\.(ts|tsx)$/.test(entry.name)
      ) {
        texts.push(readFileSync(full, 'utf8'))
      }
    }
  }
  walk(dir)
  return texts
}
describe('static plugin settings', () => {
  it('只读取 manifest.settings（含空数组），没有静态声明的插件不出现在 ui 里', async () => {
    const declared = item({ id: 'static' })
    declared.manifest.settings = [{ id: 'enabled', title: '启用', type: 'boolean', default: true }]
    const empty = item({ id: 'empty' })
    empty.manifest.settings = []
    expect(await inspectPluginUi([declared, empty, item({ id: 'none' })])).toEqual({
      ui: {
        static: { settings: declared.manifest.settings },
        empty: { settings: [] }
      },
      errors: []
    })
  })

  it('停用插件与安全模式下仍展示静态设置，不运行插件代码', async () => {
    const disabled = item({ id: 'disabled', enabled: false })
    disabled.manifest.settings = [{ id: 'x', title: 'X', type: 'string' }]
    expect((await inspectPluginUi([disabled])).ui.disabled?.settings).toHaveLength(1)

    vi.stubEnv('FIZZ_SAFE_MODE', '1')
    expect((await inspectPluginUi([disabled])).ui.disabled?.settings).toHaveLength(1)
  })

  it('已安装插件按安装时间倒序（新装的在前），同时间或缺时间按 id 稳定排序', () => {
    expect(
      sortPluginCandidates([
        { id: 'old', installedAt: 1000 },
        { id: 'newest', installedAt: 3000 },
        { id: 'middle', installedAt: 2000 }
      ]).map((item) => item.id)
    ).toEqual(['newest', 'middle', 'old'])
    expect(
      sortPluginCandidates([
        { id: 'b', installedAt: 2000 },
        { id: 'a', installedAt: 2000 },
        { id: 'z' },
        { id: 'c' }
      ]).map((item) => item.id)
    ).toEqual(['a', 'b', 'c', 'z'])
  })

  it('仓库内置插件的静态 settings 合法，且源码里不调用 ctx.ui.setting', async () => {
    const pluginsDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../plugins')
    const names = readdirSync(pluginsDir).filter(name => existsSync(join(pluginsDir, name, 'plugin.json')))
    let declared = 0
    for (const name of names) {
      const dir = join(pluginsDir, name)
      const { manifest } = await readPluginManifest(dir)
      if (manifest.settings === undefined) continue
      declared++
      // 根入口只是薄壳（re-export ./src/...）：扫描整个插件源码树（排除测试与构建目录），
      // 避免把 .ui.setting( 藏进 src/ 绕过「设置项只在 plugin.json 静态声明」的约束。
      for (const source of pluginSourceTexts(dir)) {
        expect(source).not.toContain('.ui.setting(')
      }
    }
    expect(declared).toBeGreaterThanOrEqual(14)
  })
})
