/**
 * 「插件」侧栏列表模型的回归保护。
 *
 * 这条纯函数决定「点插件这一行到底打开哪个面」。写错的表现很隐蔽：点一行没反应
 * （target 取不到）、或者每次都开到错的面（order 判反），而界面上看不出原因。
 */
import { describe, expect, it } from 'vitest'
import { mobilePluginListOf, pluginListOf } from './plugin-list'
import type { PluginSurfaceView } from '@fizz/contracts/agent-api'

function surface(
  overrides: Partial<PluginSurfaceView> & Pick<PluginSurfaceView, 'pluginId' | 'kind' | 'id'>
): PluginSurfaceView {
  const { pluginId, kind, id } = overrides
  return {
    key: `${pluginId}:${kind}:${id}`,
    pluginName: '演示插件',
    title: id,
    order: 0,
    clientRev: 'rev-1',
    ...overrides
  }
}

describe('pluginListOf', () => {
  it('一个插件只出一行，默认面取 order 最小的那个 view', () => {
    const entries = pluginListOf([
      surface({ pluginId: 'demo', kind: 'view', id: 'keys', title: 'Key', order: 10 }),
      surface({ pluginId: 'demo', kind: 'view', id: 'connections', title: '连接', order: 0 })
    ])

    expect(entries).toHaveLength(1)
    expect(entries[0]?.target.id).toBe('connections')
  })

  it('说明与版本跟着插件走，没写就不塞字段（侧栏行据此决定要不要留第二行）', () => {
    const entries = pluginListOf([
      surface({
        pluginId: 'redis',
        kind: 'view',
        id: 'connections',
        pluginDescription: 'Redis 连接管理与 Key 浏览',
        pluginVersion: '1.0.0'
      }),
      surface({ pluginId: 'bare', kind: 'view', id: 'main' })
    ])

    expect(entries.find((entry) => entry.pluginId === 'redis')?.description).toBe(
      'Redis 连接管理与 Key 浏览'
    )
    expect(entries.find((entry) => entry.pluginId === 'redis')?.version).toBe('1.0.0')
    expect(entries.find((entry) => entry.pluginId === 'bare')?.description).toBeUndefined()
    expect(entries.find((entry) => entry.pluginId === 'bare')?.version).toBeUndefined()
  })

  it('多个插件按 rank 升序，且各自带上插件图标', () => {
    const entries = pluginListOf([
      surface({ pluginId: 'b', kind: 'view', id: 'main', order: 5, pluginIcon: 'data:image/svg+xml,b' }),
      surface({ pluginId: 'a', kind: 'view', id: 'main', order: 1, pluginIcon: 'data:image/svg+xml,a' })
    ])

    expect(entries.map((entry) => entry.pluginId)).toEqual(['a', 'b'])
    expect(entries[0]?.icon).toBe('data:image/svg+xml,a')
  })

  it('新安装的插件排在已安装插件前面（安装时间优先于面 order），同时间再按 rank 排', () => {
    const list = [
      surface({ pluginId: 'old', kind: 'view', id: 'main', order: 0, pluginInstalledAt: 1000 }),
      surface({ pluginId: 'new', kind: 'view', id: 'main', order: 50, pluginInstalledAt: 3000 }),
      surface({ pluginId: 'legacy', kind: 'view', id: 'main', order: 1 })
    ]
    expect(pluginListOf(list).map((entry) => entry.pluginId)).toEqual(['new', 'old', 'legacy'])
    expect(mobilePluginListOf(list).map((entry) => entry.pluginId)).toEqual(['new', 'old', 'legacy'])
    const sameTime = pluginListOf([
      surface({ pluginId: 'b', kind: 'view', id: 'main', order: 5, pluginInstalledAt: 2000 }),
      surface({ pluginId: 'a', kind: 'view', id: 'main', order: 1, pluginInstalledAt: 2000 })
    ])
    expect(sameTime.map((entry) => entry.pluginId)).toEqual(['a', 'b'])
  })
})

describe('mobilePluginListOf（手机无活动栏，入口须收编 client.activity 面）', () => {
  const activity = { id: 'api-client', title: '接口请求', surfaceId: 'sidebar' }

  it('带 activity 的插件打开 activity.surfaceId 指定的面，而不是 subpage 子页；桌面不列这种插件', () => {
    const list = [
      surface({ pluginId: 'api', pluginName: '接口请求', kind: 'view', id: 'sidebar', placement: 'sidebar', order: 0, pluginActivity: activity }),
      surface({ pluginId: 'api', pluginName: '接口请求', kind: 'view', id: 'request', placement: 'subpage', order: 10, pluginActivity: activity })
    ]
    expect(mobilePluginListOf(list)[0]?.target.id).toBe('sidebar')
    // 桌面：sidebar 面被跳过、subpage 子页不参与默认面推导 → 该插件没有可点的 tab 入口，不进插件列表
    // （它的入口是活动栏图标 + 侧栏）。缺参直接打开 request 子页会报错 / 错页，这是被禁止的回归。
    expect(pluginListOf(list)).toEqual([])
  })

  it('subpage 面不参与任何入口推导：有 tab 主面的普通插件仍取 tab 主面，不被子页抢走', () => {
    const list = [
      surface({ pluginId: 'box', kind: 'view', id: 'main', placement: 'tab', order: 0 }),
      surface({ pluginId: 'box', kind: 'view', id: 'tool', placement: 'subpage', order: -10 })
    ]
    expect(pluginListOf(list).map((entry) => entry.target.id)).toEqual(['main'])
    expect(mobilePluginListOf(list).map((entry) => entry.target.id)).toEqual(['main'])
  })

  it('pluginActivity 缺省但仍有 sidebar 面时回退 sidebar 最低 order 面，不会丢入口也不会开子页', () => {
    const entries = mobilePluginListOf([
      surface({ pluginId: 'redis', kind: 'view', id: 'connections', placement: 'sidebar', order: 0 }),
      surface({ pluginId: 'redis', kind: 'view', id: 'key', order: 10 })
    ])
    expect(entries).toHaveLength(1)
    expect(entries[0]?.target.id).toBe('connections')
  })

  it('只有 sidebar 面且未标 placement 的普通插件都正常出现，普通 tab 插件取 order 最小的面', () => {
    const entries = mobilePluginListOf([
      surface({ pluginId: 'only-sidebar', kind: 'view', id: 'main-side', placement: 'sidebar' }),
      surface({ pluginId: 'meet', kind: 'view', id: 'room', order: 10 }),
      surface({ pluginId: 'meet', kind: 'view', id: 'lobby', order: 0 })
    ])
    expect(entries.map((e) => [e.pluginId, e.target.id])).toEqual([
      ['only-sidebar', 'main-side'],
      ['meet', 'lobby']
    ])
  })
})

describe('清单静态文案多语言', () => {
  it('pluginListOf 按语言本地化插件名 / 描述 / 面标题，缺译文回落清单原字段', () => {
    const i18n = {
      zh: { name: '演示插件', description: '中文说明', 'surface.main.title': '主界面' },
      en: { name: 'Demo Plugin', 'surface.main.title': 'Main view' }
    }
    const list = [
      surface({
        pluginId: 'demo',
        pluginName: '演示插件',
        pluginDescription: '中文说明',
        pluginI18n: i18n,
        kind: 'view',
        id: 'main',
        title: '主界面'
      })
    ]
    const en = pluginListOf(list, 'en')
    expect(en[0]).toMatchObject({ name: 'Demo Plugin', target: { title: 'Main view' } })
    // description 无 en 译文 → 回落 zh 词典 / 原字段
    expect(en[0]?.description).toBe('中文说明')
    const zh = pluginListOf(list)
    expect(zh[0]).toMatchObject({ name: '演示插件', description: '中文说明', target: { title: '主界面' } })
  })
})

describe('placement: sidePanel 列表过滤', () => {
  it('桌面与手机列表都不把 sidePanel 面选作默认主区域入口；纯 sidePanel 插件不出现在主列表', () => {
    const list = [
      surface({ pluginId: 'only-overlay', kind: 'view', id: 'float', placement: 'overlay', order: 0 }),
      surface({ pluginId: 'only-status', kind: 'view', id: 'player', placement: 'statusBar', order: 0 }),
      surface({ pluginId: 'only-settings', kind: 'view', id: 'models', placement: 'settings', order: 0 }),
      surface({ pluginId: 'mixed', kind: 'view', id: 'settings', placement: 'settings', order: 0 }),
      surface({ pluginId: 'only-side', kind: 'view', id: 'only', placement: 'sidePanel', order: 0 }),
      surface({ pluginId: 'mixed', kind: 'view', id: 'side', placement: 'sidePanel', order: 0 }),
      surface({ pluginId: 'mixed', kind: 'view', id: 'main', placement: 'tab', order: 20 })
    ]
    const desktop = pluginListOf(list)
    expect(desktop.map((e) => e.pluginId)).toEqual(['mixed'])
    expect(desktop[0]?.target.id).toBe('main')

    const mobile = mobilePluginListOf(list)
    expect(mobile.map((e) => e.pluginId)).toEqual(['mixed'])
    expect(mobile[0]?.target.id).toBe('main')
  })
})
