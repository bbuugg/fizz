/**
 * 防回归：后台任务安装插件必须按 1→4 打出步骤标记；失败或取消时临时目录 / 已写入目录全部撤回，
 * 不能留下每次扫盘都报错的半个插件目录。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const state = vi.hoisted(() => ({ rootDir: '' }))

vi.mock('@fizz/plugin/loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@fizz/plugin/loader')>()),
  invalidatePluginModule: vi.fn()
}))
vi.mock('./plugin-roots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./plugin-roots')>()),
  serverPluginRoots: () => [{ dir: state.rootDir, source: 'user', label: 'test' }],
  withRuntimeConfig: (list: unknown) => list,
  discoverServerPlugins: async () => {
    const { readdir } = await import('node:fs/promises')
    const { readPluginManifest } = await import('@fizz/plugin/loader')
    const entries = await readdir(state.rootDir, { withFileTypes: true })
    const list: Array<{ id: string; dir: string; root: string; manifest: { dependencies?: Record<string, string> } }> = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      try {
        const { manifest } = await readPluginManifest(join(state.rootDir, entry.name))
        list.push({ id: manifest.id, dir: join(state.rootDir, entry.name), root: state.rootDir, manifest })
      } catch {
        // 非插件目录忽略
      }
    }
    return list
  }
}))
vi.mock('./plugin-deps', () => ({
  syncPluginRootDeps: vi.fn(async () => ({ ok: true, output: '', warnings: [], changed: false }))
}))
vi.mock('./plugin-models', () => ({ invalidatePluginModels: vi.fn(), refreshPluginModels: vi.fn(async () => {}) }))
vi.mock('./plugin-runtime', () => ({ invalidatePluginRuntime: vi.fn(async () => {}) }))
vi.mock('./conversation-hooks', () => ({ invalidateConversationHooks: vi.fn(async () => {}) }))
vi.mock('./speech/providers', () => ({ invalidateSpeechProviders: vi.fn() }))
vi.mock('./tts/providers', () => ({ invalidateTtsProviders: vi.fn() }))

import { runPluginInstall } from './plugin-installer'

function pluginFiles(id: string): Array<{ path: string; content: string }> {
  const json = JSON.stringify({ apiVersion: 1, id, name: id, version: '1.0.0', entry: 'index.ts' })
  return [
    { path: 'plugin.json', content: Buffer.from(json).toString('base64') },
    { path: 'index.ts', content: Buffer.from('export default {}').toString('base64') }
  ]
}

afterEach(async () => {
  if (state.rootDir) await rm(state.rootDir, { recursive: true, force: true })
})

describe('runPluginInstall 后台任务安装', () => {
  it('上传插件成功：打完 1-4 步骤标记，目录落在用户根并清理临时目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const logs: string[] = []
    await runPluginInstall(
      { source: 'upload', files: pluginFiles('demo-ok') },
      { signal: new AbortController().signal, log: (line) => logs.push(line) }
    )
    const stepMarks = logs.filter((line) => line.startsWith('[step:'))
    expect(stepMarks.map((line) => line.slice(0, 8))).toEqual([
      '[step:1]',
      '[step:2]',
      '[step:3]',
      '[step:4]'
    ])
    expect(await readdir(join(state.rootDir, 'demo-ok'))).toContain('plugin.json')
    expect(await readdir(state.rootDir)).toEqual(['demo-ok'])
  })

  it('清单缺失（缺 plugin.json）：失败并撤回临时目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const logs: string[] = []
    await expect(
      runPluginInstall(
        { source: 'upload', files: [{ path: 'index.ts', content: Buffer.from('x').toString('base64') }] },
        { signal: new AbortController().signal, log: (line) => logs.push(line) }
      )
    ).rejects.toThrow()
    expect(logs[0]).toContain('[step:1]')
    expect(await readdir(state.rootDir)).toEqual([])
  })

  it('signal 已取消：立即中止且不留任何目录', async () => {
    state.rootDir = await mkdtemp(join(tmpdir(), 'fizz-install-test-'))
    const controller = new AbortController()
    controller.abort()
    await expect(
      runPluginInstall(
        { source: 'upload', files: pluginFiles('demo-cancel') },
        { signal: controller.signal, log: () => {} }
      )
    ).rejects.toThrow()
    expect(await readdir(state.rootDir)).toEqual([])
  })
})
