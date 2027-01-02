// 防回归：插件库标注安装版本与可更新状态；更新只允许升级、保留数据及启停偏好，失败/取消恢复旧目录。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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

vi.mock('@fizz/workspace/git', () => ({ cloneRepo: mocks.clone, maskRepoUrl: (url: string) => url }))
vi.mock('../../../server/builtin-dirs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../server/builtin-dirs')>()
  return { ...actual, resolvePluginCatalogDir: () => mocks.catalogDir || undefined }
})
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
import { isNewerPluginVersion } from '../../../server/plugin-catalog'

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
  mocks.syncDeps.mockReset().mockResolvedValue({ ok: true, changed: false, output: '' })
  const base = await mkdtemp(join(tmpdir(), 'fizz-catalog-api-'))
  mocks.catalogDir = join(base, 'catalog')
  mocks.userDir = join(base, 'user')
  mocks.dataDir = join(base, 'data')
  await mkdir(mocks.catalogDir, { recursive: true })
  await writeFile(join(mocks.catalogDir, 'builtin-plugins.json'), JSON.stringify({ plugins: ['alpha-dir', 'beta-dir'] }))
  await mkdir(mocks.userDir, { recursive: true })
  await seedCandidate('alpha-dir', 'alpha', 'Alpha')
  await seedCandidate('beta-dir', 'beta', 'Beta')
  mocks.discover.mockImplementation(async () => {
    // 模拟发现用户级根：扫 alpha / beta 是否已复制过去
    const found: Array<{ id: string; name: string; enabled: boolean; dir: string; root: string; manifest: { version: string } }> = []
    for (const id of ['alpha', 'beta']) {
      if (existsSync(join(mocks.userDir, id, 'plugin.json'))) {
        const manifest = JSON.parse(await readFile(join(mocks.userDir, id, 'plugin.json'), 'utf8'))
        found.push({ id, name: id === 'alpha' ? 'Alpha' : 'Beta', enabled: false, dir: join(mocks.userDir, id), root: mocks.userDir, manifest })
      }
    }
    return found
  })
})

afterEach(async () => {
  if (mocks.userDir) await rm(join(mocks.userDir, '..'), { recursive: true, force: true })
})

describe('插件库与安装接口', () => {
  const update = () => runPluginInstall(
    { source: 'catalog', pluginId: 'alpha', update: true },
    { signal: new AbortController().signal, log: vi.fn() }
  )
  const setCatalogVersion = async (version: string) => {
    const file = join(mocks.catalogDir, 'alpha-dir', 'plugin.json')
    const manifest = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(file, JSON.stringify({ ...manifest, version }))
  }

  it.each([
    ['1.2.4', true], ['1.10.0', true], ['2.0.0-beta.1', true],
    ['1.2.3', false], ['1.2.2', false], ['1.2.3+build.2', false], ['1.2.3-rc.1', false]
  ])('按 semver 比较插件库 %s 与已安装版本，而非按字符串排序', async (version, updateAvailable) => {
    await install('alpha')
    await setCatalogVersion(version)
    const { plugins } = await (await GET()).json()
    expect(plugins.find((p: { id: string }) => p.id === 'alpha')).toMatchObject({
      installed: true, installedVersion: '1.2.3', version, updateAvailable
    })
    expect(plugins.find((p: { id: string }) => p.id === 'beta')).toMatchObject({ installed: false, updateAvailable: false })
  })

  it.each([[undefined, '1.0.0'], ['1.0.0', undefined], ['invalid', '1.0.0'], ['1.0.0', 'invalid']])('缺失或非法版本不推断为可更新：%s / %s', (candidate, current) => {
    expect(isNewerPluginVersion(candidate, current)).toBe(false)
  })

  it('更新保留设置、密钥、数据和停用状态，整体替换代码并刷新版本状态', async () => {
    await install('alpha')
    await setCatalogVersion('1.3.0')
    const dataDir = join(mocks.dataDir, 'plugins', 'alpha')
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'state.json'), 'keep')
    await writeFile(join(mocks.userDir, 'alpha', 'obsolete.js'), 'old')
    await update()
    expect(JSON.parse(await readFile(join(mocks.userDir, 'alpha', 'plugin.json'), 'utf8')).version).toBe('1.3.0')
    expect(existsSync(join(mocks.userDir, 'alpha', 'obsolete.js'))).toBe(false)
    expect(await readFile(join(dataDir, 'state.json'), 'utf8')).toBe('keep')
    expect(domain.deletePluginValues).not.toHaveBeenCalled()
    expect(domain.saveGlobalPluginSettings).not.toHaveBeenCalled()
    const { plugins } = await (await GET()).json()
    expect(plugins.find((p: { id: string }) => p.id === 'alpha')).toMatchObject({ installedVersion: '1.3.0', updateAvailable: false })
    expect(await readdir(mocks.userDir)).toEqual(['alpha'])
  })

  it('更新拒绝未安装、同版本和降级，即使调用方确认覆盖也不绕过版本检查', async () => {
    await expect(update()).rejects.toThrow('未安装')
    await install('alpha')
    await expect(update()).rejects.toThrow('没有可更新的版本')
    await setCatalogVersion('1.0.0')
    await expect(runPluginInstall({ source: 'catalog', pluginId: 'alpha', update: true }, {
      signal: new AbortController().signal, log: vi.fn(), replaceId: 'alpha'
    })).rejects.toThrow('没有可更新的版本')
    expect(JSON.parse(await readFile(join(mocks.userDir, 'alpha', 'plugin.json'), 'utf8')).version).toBe('1.2.3')
    expect(await readdir(mocks.userDir)).toEqual(['alpha'])
  })

  it.each(['failure', 'cancel'])('更新 %s 时恢复旧代码，清理新目录且保留数据', async (mode) => {
    await install('alpha')
    await setCatalogVersion('1.3.0')
    await writeFile(join(mocks.userDir, 'alpha', 'old.js'), 'keep')
    const controller = new AbortController()
    mocks.syncDeps.mockImplementationOnce(async () => {
      if (mode === 'cancel') controller.abort()
      throw new Error('mock dependency failure')
    })
    await expect(runPluginInstall({ source: 'catalog', pluginId: 'alpha', update: true }, {
      signal: controller.signal, log: vi.fn()
    })).rejects.toThrow()
    expect(JSON.parse(await readFile(join(mocks.userDir, 'alpha', 'plugin.json'), 'utf8')).version).toBe('1.2.3')
    expect(await readFile(join(mocks.userDir, 'alpha', 'old.js'), 'utf8')).toBe('keep')
    expect(domain.deletePluginValues).not.toHaveBeenCalled()
    expect(domain.saveGlobalPluginSettings).not.toHaveBeenCalled()
    expect(await readdir(mocks.userDir)).toEqual(['alpha'])
  })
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

  it('只列出 builtin-plugins.json 白名单内的插件目录，忽略未列出的候选仓库', async () => {
    await seedCandidate('ignored-dir', 'ignored', 'Ignored')
    const res = await GET()
    expect(res.status).toBe(200)
    const data = (await res.json()) as { plugins: Array<{ id: string }> }
    expect(data.plugins.map((p) => p.id)).toEqual(['alpha', 'beta'])
    await expect(install('ignored')).rejects.toThrow('找不到')
  })

  it('清单非法时插件库为空，不回退成扫描整个 plugins 目录', async () => {
    await writeFile(join(mocks.catalogDir, 'builtin-plugins.json'), '{broken')
    const res = await GET()
    expect(res.status).toBe(200)
    expect(((await res.json()) as { plugins: unknown[] }).plugins).toEqual([])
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
