/** 防回归：手机版插件页内视图栈要保留前页（pop 后延迟卸载）、逐级返回且不重置栈顶。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PLUGIN_VIEW_LEAVE_MS,
  askPluginViewCloseGuards,
  ensurePluginViewStack,
  getPluginViewStackSnapshot,
  popPluginView,
  prunePluginViewStacks,
  pushPluginView,
  registerPluginViewCloseGuard,
  resetPluginViewStacks,
  setPluginViewStackMode,
  setPluginViewTitle
} from './plugin-view-stack'

const TAB = 'plugin:1'
const root = {
  pluginId: 'demo',
  surfaceId: 'list',
  label: '列表',
  title: '列表页'
}

beforeEach(() => {
  resetPluginViewStacks()
  setPluginViewStackMode(false)
})

afterEach(() => {
  vi.useRealTimers()
  resetPluginViewStacks()
  setPluginViewStackMode(false)
})

describe('plugin-view-stack', () => {
  it('ensure 幂等：重复初始化根页面不会清掉已经压入的详情页', () => {
    ensurePluginViewStack(TAB, root)
    pushPluginView(TAB, {
      pluginId: 'demo',
      surfaceId: 'detail',
      params: { id: 'a' },
      label: '详情',
      title: '详情页'
    })
    ensurePluginViewStack(TAB, root)
    const snapshot = getPluginViewStackSnapshot(TAB)
    expect(snapshot.active.map((entry) => entry.surfaceId)).toEqual(['list', 'detail'])
    expect(snapshot.active.map((entry) => entry.params)).toEqual([undefined, { id: 'a' }])
  })

  it('push 同一页（同面同参数）只保留一层，避免无限叠页', () => {
    ensurePluginViewStack(TAB, root)
    const detail = {
      pluginId: 'demo',
      surfaceId: 'detail',
      params: { id: 'a' },
      label: '详情',
      title: '详情页'
    }
    expect(pushPluginView(TAB, detail)).toBe(true)
    expect(pushPluginView(TAB, detail)).toBe(false)
    expect(getPluginViewStackSnapshot(TAB).active).toHaveLength(2)
  })

  it('pop 逐级返回；被 pop 的页在延迟窗口内仍挂载，超时后才从 rendered 移除', () => {
    vi.useFakeTimers()
    ensurePluginViewStack(TAB, root)
    pushPluginView(TAB, {
      pluginId: 'demo',
      surfaceId: 'detail',
      params: { id: 'a' },
      label: '详情 A',
      title: '详情 A'
    })
    pushPluginView(TAB, {
      pluginId: 'demo',
      surfaceId: 'detail',
      params: { id: 'b' },
      label: '详情 B',
      title: '详情 B'
    })

    expect(popPluginView(TAB)).toBe(true)
    let snapshot = getPluginViewStackSnapshot(TAB)
    expect(snapshot.active.map((entry) => entry.params)).toEqual([undefined, { id: 'a' }])
    expect(snapshot.rendered).toHaveLength(3)

    vi.advanceTimersByTime(PLUGIN_VIEW_LEAVE_MS - 1)
    expect(getPluginViewStackSnapshot(TAB).rendered).toHaveLength(3)
    vi.advanceTimersByTime(1)
    snapshot = getPluginViewStackSnapshot(TAB)
    expect(snapshot.rendered).toHaveLength(2)
    expect(snapshot.rendered.map((entry) => entry.params)).toEqual([undefined, { id: 'a' }])

    expect(popPluginView(TAB)).toBe(true)
    expect(getPluginViewStackSnapshot(TAB).active).toHaveLength(1)
    // 栈底再返回 = false，由手机壳离开内容屏并关闭插件标签
    expect(popPluginView(TAB)).toBe(false)
  })

  it('setTitle 只改对应栈页的标题，不串到其他页', () => {
    ensurePluginViewStack(TAB, root)
    pushPluginView(TAB, {
      pluginId: 'demo',
      surfaceId: 'detail',
      label: '详情',
      title: '详情'
    })
    const [rootEntry, detailEntry] = getPluginViewStackSnapshot(TAB).active
    setPluginViewTitle(TAB, detailEntry.id, '已修改')
    const next = getPluginViewStackSnapshot(TAB).active
    expect(next[0].label).toBe(rootEntry.label)
    expect(next[1].label).toBe('已修改')
    expect(next[1].title).toBe('已修改')
    // 空白标题忽略
    setPluginViewTitle(TAB, detailEntry.id, '   ')
    expect(getPluginViewStackSnapshot(TAB).active[1].label).toBe('已修改')
  })

  it('关闭守卫按栈内各页汇总，任意一页拒绝就拦下；注销后放行', async () => {
    ensurePluginViewStack(TAB, root)
    pushPluginView(TAB, {
      pluginId: 'demo',
      surfaceId: 'detail',
      label: '详情',
      title: '详情'
    })
    const detailEntry = getPluginViewStackSnapshot(TAB).active[1]
    let allowed = false
    const unregister = registerPluginViewCloseGuard(detailEntry.id, () => () => allowed)

    expect(await askPluginViewCloseGuards(TAB)).toBe(false)
    allowed = true
    expect(await askPluginViewCloseGuards(TAB)).toBe(true)
    unregister()
    expect(await askPluginViewCloseGuards(TAB)).toBe(true)
  })

  it('prune 回收已关闭标签的栈与定时器', () => {
    vi.useFakeTimers()
    ensurePluginViewStack(TAB, root)
    pushPluginView(TAB, {
      pluginId: 'demo',
      surfaceId: 'detail',
      label: '详情',
      title: '详情'
    })
    popPluginView(TAB)
    prunePluginViewStacks([])
    expect(getPluginViewStackSnapshot(TAB).active).toEqual([])
    vi.advanceTimersByTime(PLUGIN_VIEW_LEAVE_MS * 2)
    expect(getPluginViewStackSnapshot(TAB).rendered).toEqual([])
  })
})
