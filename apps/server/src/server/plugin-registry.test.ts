/**
 * 防回归：在线插件目录从 fizz-plugins 组织清单发现插件，缓存命中不重复请求；
 * 本地安装 / 更新 / 卸载状态不能随远端目录缓存冻结。
 * 强制刷新失败应抛出错误（前端据此 toast 并保留旧列表），且不能清掉服务端缓存；清单传输失败不能伪装成空目录。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const installed = vi.hoisted(() => ({ plugins: [] as Array<{ id: string; manifest?: { version?: string } }> }))
vi.mock('./plugin-roots', () => ({
  discoverServerPlugins: async () => installed.plugins
}))

const repos = [
  { name: 'snow-fox', default_branch: 'master', archived: false, fork: false },
  { name: 'archived-one', default_branch: 'master', archived: true, fork: false },
  { name: 'broken-one', default_branch: 'master', archived: false, fork: false }
]

function makeFetch(opts: { fail?: boolean; manifestId?: string } = {}) {
  return vi.fn(async (input: string | URL | Request) => {
    if (opts.fail) throw new Error('network down')
    const url = String(input)
    if (url.includes('api.github.com/orgs/fizz-plugins/repos')) {
      return new Response(JSON.stringify(repos), { status: 200 })
    }
    if (url.includes('/snow-fox/master/plugin.json')) {
      return new Response(JSON.stringify({
        id: opts.manifestId ?? 'snow-fox',
        name: '桌宠 · 小麦',
        version: '1.0.3',
        description: '桌面小麦',
        tags: ['桌面'],
        icon: 'icon.svg'
      }), { status: 200 })
    }
    if (url.includes('/snow-fox/master/icon.svg')) {
      return new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', { status: 200 })
    }
    return new Response('not found', { status: 404 })
  })
}

async function freshModule() {
  vi.resetModules()
  return import('./plugin-registry')
}

beforeEach(() => {
  installed.plugins = []
  vi.unstubAllGlobals()
})

describe('在线插件目录', () => {
  it('按组织仓库清单生成目录项、内联图标并按已安装版本标记更新', async () => {
    vi.stubGlobal('fetch', makeFetch())
    installed.plugins = [{ id: 'snow-fox', manifest: { version: '1.0.2' } }]
    const { listOnlinePluginCatalog } = await freshModule()
    const items = await listOnlinePluginCatalog()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'snow-fox', name: '桌宠 · 小麦', version: '1.0.3',
      installed: true, installedVersion: '1.0.2', updateAvailable: true
    })
    expect(items[0].icon).toMatch(/^data:image\/svg\+xml,/)
  })

  it('缓存有效期内复用结果，刷新失败抛错且不清除旧缓存', async () => {
    const fetchMock = makeFetch()
    vi.stubGlobal('fetch', fetchMock)
    const { listOnlinePluginCatalog } = await freshModule()
    await listOnlinePluginCatalog()
    await listOnlinePluginCatalog()
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('api.github.com/orgs'))).toHaveLength(1)

    vi.stubGlobal('fetch', makeFetch({ fail: true }))
    await expect(listOnlinePluginCatalog({ refresh: true })).rejects.toThrow('network down')
    const stale = await listOnlinePluginCatalog()
    expect(stale.map(item => item.id)).toEqual(['snow-fox'])
  })

  it('命中远端缓存后仍反映安装和更新，并且不修改之前的响应', async () => {
    const fetchMock = makeFetch()
    vi.stubGlobal('fetch', fetchMock)
    const { listOnlinePluginCatalog } = await freshModule()
    const before = await listOnlinePluginCatalog()
    const requests = fetchMock.mock.calls.length
    installed.plugins = [{ id: 'snow-fox', manifest: { version: '1.0.2' } }]
    expect((await listOnlinePluginCatalog())[0]).toMatchObject({
      installed: true, installedVersion: '1.0.2', updateAvailable: true
    })
    installed.plugins = [{ id: 'snow-fox', manifest: { version: '1.0.3' } }]
    expect((await listOnlinePluginCatalog())[0]).toMatchObject({
      installed: true, installedVersion: '1.0.3', updateAvailable: false
    })
    expect(before[0].installed).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(requests)
  })

  it('命中远端缓存后立即反映卸载，不保留已安装版本', async () => {
    vi.stubGlobal('fetch', makeFetch())
    installed.plugins = [{ id: 'snow-fox', manifest: { version: '1.0.2' } }]
    const { listOnlinePluginCatalog } = await freshModule()
    await listOnlinePluginCatalog()
    installed.plugins = []
    const items = await listOnlinePluginCatalog()
    expect(items[0].installed).toBe(false)
    expect(items[0].installedVersion).toBeUndefined()
    expect(items[0].updateAvailable).toBe(false)
  })

  it('远端过期且离线时，回退缓存仍合并最新本地安装状态', async () => {
    vi.stubGlobal('fetch', makeFetch())
    const { listOnlinePluginCatalog } = await freshModule()
    await listOnlinePluginCatalog()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60 * 1000)
    try {
      installed.plugins = [{ id: 'snow-fox', manifest: { version: '1.0.3' } }]
      vi.stubGlobal('fetch', makeFetch({ fail: true }))
      expect((await listOnlinePluginCatalog())[0]).toMatchObject({
        installed: true, installedVersion: '1.0.3', updateAvailable: false
      })
    } finally {
      clock.mockRestore()
    }
  })

  it('清单 id 与仓库名不一致时跳过，避免点安装装错仓库', async () => {
    vi.stubGlobal('fetch', makeFetch({ manifestId: 'other-plugin' }))
    const { listOnlinePluginCatalog } = await freshModule()
    expect(await listOnlinePluginCatalog()).toEqual([])
  })
})

it('清单下载失败时拒绝刷新且保留完整缓存，404 非插件仓库仍可跳过', async () => {
  const normalFetch = makeFetch()
  vi.stubGlobal('fetch', normalFetch)
  const { listOnlinePluginCatalog } = await freshModule()
  const before = await listOnlinePluginCatalog()
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input).includes('/snow-fox/master/plugin.json')) return new Response('unavailable', { status: 503 })
    return normalFetch(input)
  }))
  await expect(listOnlinePluginCatalog({ refresh: true })).rejects.toThrow('503')
  expect(await listOnlinePluginCatalog()).toEqual(before)
})

it('清单请求超时不会把已有插件当成已移除', async () => {
  const normalFetch = makeFetch()
  vi.stubGlobal('fetch', normalFetch)
  const { listOnlinePluginCatalog } = await freshModule()
  const before = await listOnlinePluginCatalog()
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    if (String(input).includes('/snow-fox/master/plugin.json')) throw new DOMException('timed out', 'TimeoutError')
    return normalFetch(input)
  }))
  await expect(listOnlinePluginCatalog({ refresh: true })).rejects.toThrow('timed out')
  expect(await listOnlinePluginCatalog()).toEqual(before)
})

it('缓存命中不解析凭据，并发刷新只进行一次异步凭据探测', async () => {
  vi.stubGlobal('fetch', makeFetch())
  const { listOnlinePluginCatalog } = await freshModule()
  const githubToken = vi.fn(async () => 'fixture-token')
  await Promise.all([listOnlinePluginCatalog({ githubToken }), listOnlinePluginCatalog({ githubToken })])
  expect(githubToken).toHaveBeenCalledTimes(1)
  await listOnlinePluginCatalog({ githubToken })
  expect(githubToken).toHaveBeenCalledTimes(1)
  await listOnlinePluginCatalog({ refresh: true, githubToken })
  expect(githubToken).toHaveBeenCalledTimes(2)
})
