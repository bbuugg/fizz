/** 防止修改入口可见性或单个插件启停时重启其他插件。 */
import { beforeEach, expect, it, vi } from 'vitest'
import { POST } from './route'
const invalidate = vi.hoisted(() => vi.fn())
vi.mock('@/lib/server/state', () => ({ domain: {
  getGlobalPluginSettings: () => ({ disabled: ['a', 'b'] }), saveGlobalPluginSettings: vi.fn()
} }))
vi.mock('@/lib/server/plugin-runtime', () => ({ invalidatePluginRuntime: invalidate }))
vi.mock('@/lib/server/conversation-hooks', () => ({ invalidateConversationHooks: invalidate }))
vi.mock('@/lib/server/plugin-models', () => ({ refreshPluginModels: vi.fn() }))
vi.mock('@/app/api/_lib/auth', () => ({ parseJsonBody: (r: Request) => r.json() }))
vi.mock('./_lib/list', () => ({ listGlobal: () => Response.json({}) }))
beforeEach(() => { invalidate.mockClear() })
const post = (data: object) => POST(new Request('http://localhost/', { method: 'POST', body: JSON.stringify(data) }))
it('只改入口不重启', async () => {
  await post({ hiddenActivities: ['x'], disabled: ['b', 'a'] })
  expect(invalidate).not.toHaveBeenCalled()
})
it('仅重置启停发生变化的插件', async () => {
  await post({ disabled: ['b', 'c'] })
  expect(invalidate.mock.calls).toEqual([['a'], ['c']])
})
