/** 设置项只认 `plugin.json` 的静态 `settings`：列表展示不执行插件代码，停用 / 安全模式也能显示。 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PluginDescriptor } from './types'
import { enabledPluginCommands, inspectPluginUi, pluginSourceSignature, readPluginManifest, sortPluginCandidates } from './loader'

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
  // 命令入口必须与模块开关同源，设置页未保存时也要按 manifest 默认值工作。
  it('按 boolean 设置默认值和覆盖值过滤命令，同时保留无开关命令', async () => {
    const { manifest } = await readPluginManifest(resolve('plugins/agent-enhancements'))
    expect(enabledPluginCommands(manifest).map(command => command.name)).toEqual(['compact', 'git-commit'])
    expect(enabledPluginCommands(manifest, { 'slash-commands.enabled': false })).toEqual([])
    expect(enabledPluginCommands(manifest, { 'slash-commands.enabled': true }).map(command => command.name)).toEqual(['compact', 'git-commit'])
    const unrestricted = { name: 'free', title: 'Free', description: 'Always available' }
    expect(enabledPluginCommands({ ...manifest, client: { ...manifest.client!, commands: [unrestricted, ...manifest.client!.commands!] } }, { 'slash-commands.enabled': false })).toEqual([unrestricted])
  })

  it('拒绝引用非 boolean 设置项的命令开关', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fizz-command-setting-'))
    try {
      await writeFile(join(root, 'index.ts'), 'export default {}')
      await writeFile(join(root, 'client.js'), '')
      await writeFile(join(root, 'plugin.json'), JSON.stringify({
        id: 'commands', name: 'Commands', version: '1.0.0', apiVersion: 1, entry: 'index.ts',
        settings: [{ id: 'flag', title: 'Flag', type: 'string' }],
        client: { entry: 'client.js', commands: [{ name: 'do-work', title: 'Do work', description: 'Work', rpc: 'run', enabledSetting: 'flag' }] }
      }))
      await expect(readPluginManifest(root)).rejects.toThrow('enabledSetting 必须引用 boolean 设置项')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  it('面允许 placement: subpage（只能带参打开的子页），未知 placement 仍拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fizz-subpage-'))
    try {
      await writeFile(join(root, 'index.ts'), 'export default {}')
      await writeFile(join(root, 'client.js'), '')
      const manifest = {
        id: 'subpage-demo', name: 'Subpage', version: '1.0.0', apiVersion: 1, entry: 'index.ts',
        client: { entry: 'client.js', surfaces: [
          { kind: 'view', id: 'main', title: 'Main' },
          { kind: 'view', id: 'detail', title: 'Detail', placement: 'subpage' }
        ] }
      }
      await writeFile(join(root, 'plugin.json'), JSON.stringify(manifest))
      const { manifest: parsed } = await readPluginManifest(root)
      expect(parsed.client?.surfaces?.find((surface) => surface.id === 'detail')?.placement).toBe('subpage')
      await writeFile(join(root, 'plugin.json'), JSON.stringify({
        ...manifest,
        client: { entry: 'client.js', surfaces: [{ kind: 'view', id: 'detail', title: 'Detail', placement: 'subpage-typo' }] }
      }))
      await expect(readPluginManifest(root)).rejects.toThrow('placement 只能是')
    } finally { await rm(root, { recursive: true, force: true }) }
  })

  // 防回归：纯前端 chunk 更新不能重启插件服务端；真正的共享/服务端源码仍须使指纹失效。
  it('服务端源码指纹忽略分包产物，但保留共享源码变化', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fizz-plugin-signature-'))
    try {
      const server = { file: join(root, 'index.ts'), clientFile: join(root, 'client.js') }
      await writeFile(server.file, 'export default {}')
      await writeFile(server.clientFile, 'client')
      const before = await pluginSourceSignature(root, server)
      await mkdir(join(root, 'client-chunks'))
      await writeFile(join(root, 'client-chunks/entry-abc.js'), 'exports.render = () => null')
      await writeFile(join(root, 'client.manifest.json'), '{}')
      expect(await pluginSourceSignature(root, server)).toBe(before)
      await writeFile(join(root, 'shared.ts'), 'export const value = 1')
      expect(await pluginSourceSignature(root, server)).not.toBe(before)
    } finally { await rm(root, { recursive: true, force: true }) }
  })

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
    // 多数插件已独立分发到 fizz-plugins 组织，仓库内置清单只保留核心插件
    expect(declared).toBeGreaterThanOrEqual(10)
  })
})
