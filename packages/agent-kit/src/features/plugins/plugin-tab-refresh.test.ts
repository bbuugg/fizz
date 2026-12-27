/**
 * 防回归：插件标签的「刷新」必须先重拉插件清单再走 `requestReloadTab`（受守卫约束），
 * 不能绕过守卫直接重挂内容。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  refreshPluginSurfaces: vi.fn(),
  requestReloadTab: vi.fn(async () => undefined)
}))
vi.mock('@fizz/agent-kit/shared/lib/plugin-surfaces', () => ({
  refreshPluginSurfaces: mocks.refreshPluginSurfaces
}))
vi.mock('@fizz/agent-kit/shell/layout/tab-reload', () => ({
  requestReloadTab: mocks.requestReloadTab
}))

import { refreshPluginTab } from './plugin-tab-refresh'

beforeEach(() => {
  mocks.refreshPluginSurfaces.mockReset()
  mocks.requestReloadTab.mockReset()
})

describe('plugin-tab-refresh', () => {
  it('刷新插件标签时先重拉插件清单，再请求受守卫保护的重挂', () => {
    const app = { api: {} } as never
    refreshPluginTab(app, 'plugin:1')
    expect(mocks.refreshPluginSurfaces).toHaveBeenCalledWith(app)
    expect(mocks.refreshPluginSurfaces.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.requestReloadTab.mock.invocationCallOrder[0]!
    )
    expect(mocks.requestReloadTab).toHaveBeenCalledWith('plugin:1')
  })
})
