/** 防止手机长按与 Web 右键菜单的重连、签出条件分叉，或误重连当前焦点会话。 */
import { describe, expect, it, vi } from 'vitest'
import { conversationMenuState, reloadMenuSession } from './conversation-menu'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../shared/lib/stores/agent-store', () => ({
  useAgentStore: { getState: () => ({ slices: { busy: { recoveryPhase: 'loading' } } }) }
}))

const idle = { backend: 'acp', running: false, waiting: false, reloading: false }

describe('会话菜单', () => {
  it('空闲 ACP 允许重连和签出', () => {
    expect(conversationMenuState(idle)).toEqual({ showReload: true, busy: false })
  })
  it('普通会话不提供 ACP 重连', () => {
    expect(conversationMenuState({ ...idle, backend: undefined }).showReload).toBe(false)
  })
  it('等待答复时也要禁用操作', () => {
    expect(conversationMenuState({ ...idle, waiting: true }).busy).toBe(true)
  })
  it('运行或恢复期间不能签出和重连', () => {
    expect(conversationMenuState({ ...idle, running: true }).busy).toBe(true)
    expect(conversationMenuState({ ...idle, reloading: true }).busy).toBe(true)
  })
  it('重连菜单所在行', async () => {
    const reload = vi.fn(async () => true)
    await reloadMenuSession('target', reload, key => key)
    expect(reload).toHaveBeenCalledWith('target')
  })
  it('菜单打开后才开始恢复也不重复重连', async () => {
    const reload = vi.fn(async () => true)
    await reloadMenuSession('busy', reload, key => key)
    expect(reload).not.toHaveBeenCalled()
  })
})
