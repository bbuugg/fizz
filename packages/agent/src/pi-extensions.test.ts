/** 防回归：Pi 原生扩展只从宿主固定目录发现，拒绝越界/符号链接，且安全模式不加载。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installedPiExtensions } from './pi-extensions'
import { resources } from './pi-engine'

const roots: string[] = []
async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), 'fizz-pi-ext-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(roots.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('installedPiExtensions', () => {
  it('目录不存在时返回空列表', async () => {
    const root = await tempRoot()
    expect(await installedPiExtensions(join(root, 'missing'))).toEqual([])
  })

  it('发现单文件与 package 入口，忽略隐藏项、node_modules 和非模块文件', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'a.mjs'), '')
    await writeFile(join(root, 'b.ts'), '')
    await writeFile(join(root, '.hidden.js'), '')
    await writeFile(join(root, 'types.d.ts'), '')
    await writeFile(join(root, 'notes.md'), '')
    await mkdir(join(root, 'node_modules'))
    await writeFile(join(root, 'node_modules', 'dep.js'), '')
    await mkdir(join(root, 'fallback'))
    await writeFile(join(root, 'fallback', 'index.js'), '')
    await mkdir(join(root, 'pack', 'sub'), { recursive: true })
    await writeFile(join(root, 'pack', 'package.json'), JSON.stringify({ pi: { extensions: ['./main.ts', 'sub/extra.js'] } }))
    await writeFile(join(root, 'pack', 'main.ts'), '')
    await writeFile(join(root, 'pack', 'sub', 'extra.js'), '')
    await mkdir(join(root, 'empty'))

    expect(await installedPiExtensions(root)).toEqual([
      join(root, 'a.mjs'),
      join(root, 'b.ts'),
      join(root, 'fallback', 'index.js'),
      join(root, 'pack', 'main.ts'),
      join(root, 'pack', 'sub', 'extra.js')
    ])
  })

  it('package 清单越界、绝对路径、缺失文件和符号链接都拒绝', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'outside.ts'), '')
    const cases: Array<[string, unknown, (dir: string) => Promise<void>]> = [
      ['越界路径', ['../outside.ts'], async () => {}],
      ['绝对路径', [join(root, 'outside.ts')], async () => {}],
      ['缺失文件', ['./missing.ts'], async () => {}],
      ['非模块文件', ['./notes.md'], async () => {}],
      ['符号链接', ['./linked.ts'], async (dir) => { await symlink(join(root, 'outside.ts'), join(dir, 'linked.ts')) }]
    ]
    for (const [label, extensions, setup] of cases) {
      const dir = join(root, label)
      await mkdir(dir)
      await writeFile(join(dir, 'package.json'), JSON.stringify({ pi: { extensions } }))
      await setup(dir)
      await expect(installedPiExtensions(root), label).rejects.toThrow(/Pi:/)
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('顶层符号链接文件不会被当成扩展', async () => {
    const root = await tempRoot()
    await writeFile(join(root, 'target.ts'), '')
    await mkdir(join(root, 'extensions'))
    await symlink(join(root, 'target.ts'), join(root, 'extensions', 'linked.ts'))
    expect(await installedPiExtensions(join(root, 'extensions'))).toEqual([])
  })

  it('加载真实 TS 扩展并解析 Pi SDK 别名，安全模式跳过磁盘与内联扩展', async () => {
    const root = await tempRoot()
    const file = join(root, 'from-disk.ts')
    await writeFile(file, `
      import { convertToLlm } from '@earendil-works/pi-coding-agent'
      if (typeof convertToLlm !== 'function') throw new Error('missing SDK alias')
      export default function (pi: any) {
        pi.on('tool_call', () => ({ block: true, reason: 'from-disk' }))
      }
    `)
    const loader = await resources('SYS', [], root)
    expect(loader.getExtensions().extensions.map(ext => ext.path)).toEqual(['<inline:fizz-base>', file])

    const inline = vi.fn()
    vi.stubEnv('FIZZ_SAFE_MODE', '1')
    const safe = await resources('SYS', [inline], root)
    expect(safe.getExtensions().extensions).toEqual([])
    expect(inline).not.toHaveBeenCalled()
  })
})
