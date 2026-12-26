// 防回归：插件库目录列表标记 installed；安装复制到用户级根并跳过 node_modules/隐藏文件，重复安装拒绝且不残留临时目录。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mocks = vi.hoisted(() => ({
  catalogDir: '',
  userDir: '',
  dataDir: '',
  clone: vi.fn(),
  invalidateRegistry: vi.fn(),
  discover: vi.fn(),
  syncDeps: vi.fn(async () => ({ ok: true, changed: false, output: '' }))
}))

vi.mock('@fizz/git', () => ({ cloneRepo: mocks.clone, maskRepoUrl: (url: string) => url }))
vi.mock('../../../server/builtin-dirs', () => ({
  resolvePluginCatalogDir: () => mocks.catalogDir || undefined
}))
vi.mock('../../../server/plugin-roots', () => ({
  serverPluginRoots: () => [{ source: 'user', dir: mocks.userDir }],
  discoverServerPlugins: mocks.discover,
  withRuntimeConfig: (items: unknown[]) => items
}))
vi.mock('@/lib/server/plugin-lifecycle', () => import('../../../server/plugin-lifecycle'))
vi.mock('@/lib/server/plugin-roots', () => ({
  invalidatePluginRegistry: mocks.invalidateRegistry,
  serverPluginRoots: () => [{ source: 'user', dir: mocks.userDir }],
  discoverServerPlugins: mocks.discover,
  pluginDataRoot: () => `${mocks.dataDir}/plugins`,
  pluginDataDir: (pluginId: string) => `${mocks.dataDir}/plugins/${pluginId}`,
  withRuntimeConfig: (items: unknown[]) => items
}))
vi.mock('../../../server/plugin-deps', () => ({ syncPluginRootDeps: mocks.syncDeps }))
vi.mock('../../../server/plugin-models', () => ({ refreshPluginModels: vi.fn() }))
vi.mock('../../../server/plugin-runtime', () => ({ invalidatePluginRuntime: vi.fn() }))
vi.mock('@/lib/server/plugin-models', () => ({
  invalidatePluginModels: vi.fn(),
  refreshPluginModels: vi.fn(async () => {})
}))
vi.mock('@/lib/server/plugin-runtime', () => ({ invalidatePluginRuntime: vi.fn(async () => {}) }))
vi.mock('@/lib/server/state', () => ({
  domain: {
    deletePluginValues: vi.fn(),
    getGlobalPluginSettings: () => ({ disabled: ['alpha'], hiddenActivities: ['alpha'] }),
    saveGlobalPluginSettings: vi.fn()
  }
}))
vi.mock('../_lib/list', () => ({
  writableRoot: () => ({ dir: mocks.userDir, source: 'user' }),
  listGlobal: vi.fn(async () => Response.json({ ok: true }))
}))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status })
}))
vi.mock('@fizz/plugin/loader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fizz/plugin/loader')>()
  return {
    ...actual,
    invalidatePluginModule: vi.fn()
  }
})

import { GET } from './route'
import { POST as uninstall } from '../uninstall/route'
import { domain } from '@/lib/server/state'
import { runPluginInstall } from '../../../server/plugin-installer'

const post = (body: unknown) =>
  new Request('http://localhost/api/plugins/uninstall', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

const install = (pluginId: string) => runPluginInstall(
  { source: 'catalog', pluginId },
  { signal: new AbortController().signal, log: vi.fn() }
)

async function seedCandidate(dirName: string, id: string, name = id) {
  const dir = join(mocks.catalogDir, dirName)
  await mkdir(join(dir, 'node_modules', 'frontend-only'), { recursive: true })
  await mkdir(join(dir, '.build'), { recursive: true })
  await writeFile(
    join(dir, 'plugin.json'),
    JSON.stringify({ id, name, version: '1.2.3', apiVersion: 1, description: `${name} desc`, entry: 'index.ts' })
  )
  await writeFile(join(dir, 'index.ts'), 'export default { name: "test", apply() {} }')
  await writeFile(join(dir, 'node_modules', 'frontend-only', 'a.js'), 'should not copy')
  await writeFile(join(dir, '.build', 'tmp.js'), 'should not copy')
}

beforeEach(async () => {
  vi.clearAllMocks()
  const base = await mkdtemp(join(tmpdir(), 'fizz-catalog-api-'))
  mocks.catalogDir = join(base, 'catalog')
  mocks.userDir = join(base, 'user')
  mocks.dataDir = join(base, 'data')
  await mkdir(mocks.catalogDir, { recursive: true })
  await mkdir(mocks.userDir, { recursive: true })
  await seedCandidate('alpha-dir', 'alpha', 'Alpha')
  await seedCandidate('beta-dir', 'beta', 'Beta')
  mocks.discover.mockImplementation(async () => {
    // 模拟发现用户级根：扫 alpha / beta 是否已复制过去
    const found: Array<{ id: string; name: string; enabled: boolean; dir: string; root: string }> = []
    for (const id of ['alpha', 'beta']) {
      if (existsSync(join(mocks.userDir, id, 'plugin.json'))) {
        found.push({ id, name: id === 'alpha' ? 'Alpha' : 'Beta', enabled: true, dir: join(mocks.userDir, id), root: mocks.userDir })
      }
    }
    return found
  })
})

afterEach(async () => {
  if (mocks.userDir) await rm(join(mocks.userDir, '..'), { recursive: true, force: true })
})

describe('插件库与安装接口', () => {
  it('卸载默认保留数据，清除启停记录和安装副本，保留插件库原件并允许重新安装', async () => {
    await install('alpha')
    const dataDir = join(mocks.dataDir, 'plugins', 'alpha')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'state.json'), 'keep')
    mocks.invalidateRegistry.mockClear()
    expect((await uninstall(post({ pluginId: 'alpha' }))).status).toBe(200)
    expect(mocks.invalidateRegistry).toHaveBeenCalledOnce()
    expect(await readdir(mocks.userDir)).toEqual([])
    expect(domain.deletePluginValues).not.toHaveBeenCalled()
    expect(existsSync(join(dataDir, 'state.json'))).toBe(true)
    expect(domain.saveGlobalPluginSettings).toHaveBeenCalledWith({ disabled: [], hiddenActivities: [] })
    await install('alpha')
    expect(await readdir(mocks.userDir)).toEqual(['alpha'])
  })

  it('deleteData=true 时连同设置、密钥和存储数据一起删除', async () => {
    await install('alpha')
    const dataDir = join(mocks.dataDir, 'plugins', 'alpha')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'state.json'), 'drop')
    expect((await uninstall(post({ pluginId: 'alpha', deleteData: true }))).status).toBe(200)
    expect(domain.deletePluginValues).toHaveBeenCalledWith('alpha')
    expect(existsSync(dataDir)).toBe(false)
    expect(await readdir(mocks.userDir)).toEqual([])
  })

  it('插件 id 带路径穿越时拒绝卸载，不删任何文件', async () => {
    await install('alpha')
    mocks.discover.mockResolvedValueOnce([
      { id: '../escape', name: 'Bad', enabled: true, dir: join(mocks.userDir, 'alpha'), root: mocks.userDir }
    ])
    const res = await uninstall(post({ pluginId: '../escape', deleteData: true }))
    expect(res.status).toBe(400)
    expect(existsSync(join(mocks.userDir, 'alpha'))).toBe(true)
    expect(domain.deletePluginValues).not.toHaveBeenCalled()
  })

  it('Git 安装和插件库按同一 id 判重，卸载前不能互相覆盖', async () => {
    mocks.clone.mockImplementationOnce(async ({ destDir }) => {
      await cp(join(mocks.catalogDir, 'alpha-dir'), destDir, { recursive: true })
      await mkdir(join(destDir, '.git'))
      return { code: 0 }
    })
    const options = { signal: new AbortController().signal, log: vi.fn() }
    await runPluginInstall({ source: 'git', url: 'https://example.org/plugin.git' }, options)
    expect((await readdir(join(mocks.userDir, 'alpha'))).sort()).toEqual(['index.ts', 'plugin.json'])
    await expect(runPluginInstall({ source: 'catalog', pluginId: 'alpha' }, options)).rejects.toThrow('已存在')
    expect(await readdir(mocks.userDir)).toEqual(['alpha'])
    expect(mocks.syncDeps).toHaveBeenCalledOnce()
  })

  it('取消克隆后清空下载与安装临时目录', async () => {
    const controller = new AbortController()
    mocks.clone.mockImplementationOnce(async ({ signal }) => {
      expect(signal).toBe(controller.signal)
      controller.abort()
      throw new Error('已取消')
    })
    await expect(runPluginInstall({ source: 'git', url: 'https://example.org/plugin.git' }, {
      signal: controller.signal, log: vi.fn()
    })).rejects.toThrow('已取消')
    expect(await readdir(mocks.userDir)).toEqual([])
  })

  it('安装冲突回滚时保留未被扫描到的原目录', async () => {
    const path = join(mocks.userDir, 'alpha', 'existing')
    await mkdir(join(mocks.userDir, 'alpha'), { recursive: true })
    await writeFile(path, 'keep')
    await expect(install('alpha')).rejects.toThrow('已存在')
    expect(existsSync(path)).toBe(true)
  })
  it('GET 返回 plugins/ 下候选并标注 installed，但安装前不会进入已安装列表', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const data = (await res.json()) as { plugins: Array<{ id: string; name: string; installed: boolean; icon?: string }> }
    expect(data.plugins.map((p) => [p.id, p.name, p.installed])).toEqual([
      ['alpha', 'Alpha', false],
      ['beta', 'Beta', false]
    ])
    expect(mocks.discover).toHaveBeenCalled()
  })

  it('插件库安装复制源码到用户级根，跳过 node_modules 与隐藏目录', async () => {
    await install('alpha')
    const installedDir = join(mocks.userDir, 'alpha')
    expect(existsSync(join(installedDir, 'plugin.json'))).toBe(true)
    expect(existsSync(join(installedDir, 'index.ts'))).toBe(true)
    expect(existsSync(join(installedDir, 'node_modules'))).toBe(false)
    expect(existsSync(join(installedDir, '.build'))).toBe(false)
    // 临时目录已 rename 干净，不留 .install-* 残留
    expect((await readdir(mocks.userDir)).filter((n) => n.startsWith('.'))).toEqual([])
    expect(mocks.syncDeps).toHaveBeenCalledTimes(1)

    // 装完再查 GET 该候选变成 installed=true
    const catalog = (await (await GET()).json()) as { plugins: Array<{ id: string; installed: boolean }> }
    expect(catalog.plugins.find((p) => p.id === 'alpha')?.installed).toBe(true)
  })

  it('拒绝重复、未知或带路径穿越的 id，不残留临时文件', async () => {
    await install('alpha')
    await expect(install('alpha')).rejects.toThrow('已存在')
    await expect(install('nope')).rejects.toThrow('找不到')
    await expect(install('../alpha')).rejects.toThrow('找不到')
    expect((await readdir(mocks.userDir)).filter((n) => n.startsWith('.'))).toEqual([])
  })

  it('清单校验失败（发现不到刚写入的插件）时撤回刚复制的目录', async () => {
    // 第一次（判重）找不到已装插件，第二次（步骤 4 校验清单）仍发现不到刚写入的目录
    mocks.discover.mockResolvedValueOnce([]).mockResolvedValueOnce([])
    await expect(install('beta')).rejects.toThrow('plugin.json 未通过校验')
    expect(existsSync(join(mocks.userDir, 'beta'))).toBe(false)
    expect((await readdir(mocks.userDir)).filter((n) => n.startsWith('.'))).toEqual([])
  })
})
