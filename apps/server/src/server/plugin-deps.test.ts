// 防回归：替换目录前的扫描快照不能被拿来安装新版本依赖。
import { expect, it, vi } from 'vitest'
import { resolve } from 'node:path'
import { syncPluginRootDeps } from './plugin-deps'

const sync = vi.hoisted(() => vi.fn(async () => ({ ok: true, changed: true })))
vi.mock('@fizz/plugin/deps', () => ({ syncRootDependencies: sync }))
vi.mock('./plugin-roots', () => ({
  discoverServerPlugins: async (opts?: { refresh?: boolean }) => opts?.refresh ? [{
    id: 'demo', root: resolve('.'), dir: resolve('demo'), manifest: { dependencies: { example: '2' } }
  }] : []
}))

it('安装依赖时重新发现已落盘的插件', async () => {
  await syncPluginRootDeps({ rootDir: '.', pluginId: 'demo' })
  expect(sync).toHaveBeenCalledWith(expect.objectContaining({
    owners: [{ id: 'demo', dir: resolve('demo'), dependencies: { example: '2' } }]
  }))
})
