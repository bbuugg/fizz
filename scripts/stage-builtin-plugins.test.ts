/** 防回归：桌面端打包只拷清单里列出的内置插件，submodule 候选仓库与依赖/中间产物不随包分发。 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { readBuiltinPluginNames, stageBuiltinPlugins } from './stage-builtin-plugins.mjs'

const roots: string[] = []

function fixture(plugins: string[], dirs: Record<string, string[]>) {
  const root = mkdtempSync(join(tmpdir(), 'fizz-stage-plugins-'))
  roots.push(root)
  const pluginsDir = join(root, 'plugins')
  mkdirSync(pluginsDir, { recursive: true })
  writeFileSync(join(pluginsDir, 'builtin-plugins.json'), JSON.stringify({ plugins }))
  for (const [name, files] of Object.entries(dirs)) {
    mkdirSync(join(pluginsDir, name), { recursive: true })
    for (const file of files) {
      const path = join(pluginsDir, name, file)
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, 'x')
    }
  }
  return { root, outDir: join(root, 'out', 'builtin-plugins') }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('stageBuiltinPlugins', () => {
  it('只拷清单里列出的插件，忽略未列出的候选仓库与 node_modules/.build/.git', () => {
    const { root, outDir } = fixture(['alpha', 'beta'], {
      alpha: ['plugin.json', 'index.ts', 'node_modules/dep/a.js', '.build/tmp.js', '.git'],
      beta: ['plugin.json', 'client.js'],
      'submodule-candidate': ['plugin.json', 'index.ts']
    })

    expect(stageBuiltinPlugins({ repoRoot: root, outDir })).toEqual(['alpha', 'beta'])

    expect(existsSync(join(outDir, 'alpha', 'plugin.json'))).toBe(true)
    expect(existsSync(join(outDir, 'alpha', 'node_modules'))).toBe(false)
    expect(existsSync(join(outDir, 'alpha', '.build'))).toBe(false)
    expect(existsSync(join(outDir, 'alpha', '.git'))).toBe(false)
    expect(existsSync(join(outDir, 'beta', 'client.js'))).toBe(true)
    expect(existsSync(join(outDir, 'submodule-candidate'))).toBe(false)
    expect(JSON.parse(readFileSync(join(outDir, 'builtin-plugins.json'), 'utf8'))).toEqual({
      plugins: ['alpha', 'beta']
    })
  })

  it('重复运行会先清空旧产物，清单移除的插件不会残留', () => {
    const { root, outDir } = fixture(['alpha'], { alpha: ['plugin.json'] })
    stageBuiltinPlugins({ repoRoot: root, outDir })
    writeFileSync(join(root, 'plugins', 'builtin-plugins.json'), JSON.stringify({ plugins: [] }))
    stageBuiltinPlugins({ repoRoot: root, outDir })
    expect(existsSync(join(outDir, 'alpha'))).toBe(false)
    expect(existsSync(join(outDir, 'builtin-plugins.json'))).toBe(true)
  })

  it('清单缺失、非法 JSON、非法条目或列出的目录缺 plugin.json 都报错', () => {
    const missing = fixture([], {})
    rmSync(join(missing.root, 'plugins', 'builtin-plugins.json'))
    expect(() => readBuiltinPluginNames(missing.root)).toThrow('无法读取内置插件清单')

    const badJson = fixture([], {})
    writeFileSync(join(badJson.root, 'plugins', 'builtin-plugins.json'), '{not json')
    expect(() => readBuiltinPluginNames(badJson.root)).toThrow('无法读取内置插件清单')

    const badEntry = fixture(['../escape'], {})
    expect(() => readBuiltinPluginNames(badEntry.root)).toThrow('格式错误')

    const absent = fixture(['alpha'], {})
    expect(() => stageBuiltinPlugins({ repoRoot: absent.root, outDir: absent.outDir })).toThrow('缺少 plugin.json')
  })

  it('仓库内的内置插件清单条目都对应真实插件', () => {
    const repoRoot = fileURLToPath(new URL('..', import.meta.url))
    const names = readBuiltinPluginNames(repoRoot)
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) {
      expect(existsSync(join(repoRoot, 'plugins', name, 'plugin.json'))).toBe(true)
    }
  })

  it('.dockerignore 只放行内置插件清单列出的 plugins 子目录', () => {
    const repoRoot = fileURLToPath(new URL('..', import.meta.url))
    const names = readBuiltinPluginNames(repoRoot)
    const lines = readFileSync(join(repoRoot, '.dockerignore'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
    expect(lines).toContain('plugins/*')
    const allowed = lines.filter((line) => line.startsWith('!plugins/')).map((line) => line.slice('!plugins/'.length))
    expect(allowed.sort()).toEqual(['builtin-plugins.json', ...names].sort())
  })
})
