/** 防回归：消息区状态只更新系统 toast；流式重渲染不刷屏，结束 / 换会话 / 卸载会清场，重连不串会话。 */
import { useEffect, useId } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { setLanguage, t } from '@fizz/i18n'
import { useChatStatusToasts, type ChatStatusToastProps } from './use-chat-status-toasts'

vi.mock('react', () => ({ useEffect: vi.fn(), useId: vi.fn(() => 'panel-1') }))
vi.mock('sonner', () => ({ toast: { loading: vi.fn(), warning: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => t }))

// 只执行 effect 的依赖变化与清理，不建 DOM、不起服务器。
let effects: { deps: readonly unknown[]; cleanup?: () => void }[]
function render(props: Partial<ChatStatusToastProps> = {}) {
  vi.mocked(useEffect).mockClear()
  useChatStatusToasts({ conversationId: 'conv-1', progressText: null, reconnectAttempt: null, ...props })
  vi.mocked(useEffect).mock.calls.forEach(([effect, deps = []], index) => {
    const previous = effects[index]
    if (previous && deps.length === previous.deps.length && deps.every((value, i) => Object.is(value, previous.deps[i]))) return
    previous?.cleanup?.()
    const cleanup = effect()
    effects[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useId).mockReturnValue('panel-1')
  effects = []
  setLanguage('zh')
})

describe('消息区系统 toast', () => {
  it('阶段变化更新同一条 loading，普通重渲染不重复弹，完成后关闭', () => {
    render({ progressText: '正在删除消息…' })
    const id = vi.mocked(toast.loading).mock.calls[0][1]!.id
    expect(toast.loading).toHaveBeenLastCalledWith('正在删除消息…', expect.objectContaining({
      id, duration: Infinity, closeButton: true, position: 'top-center',
    }))
    render({ progressText: '正在删除消息…' })
    expect(toast.loading).toHaveBeenCalledTimes(1)
    render({ progressText: '正在同步聊天记录…' })
    expect(toast.loading).toHaveBeenLastCalledWith('正在同步聊天记录…', expect.objectContaining({
      id, duration: Infinity, closeButton: true, position: 'top-center',
    }))
    expect(toast.dismiss).not.toHaveBeenCalledWith(id)
    render()
    expect(toast.dismiss).toHaveBeenCalledWith(id)
  })

  it('重连只更新原 toast，快捷操作绑定所属会话，恢复后关闭', () => {
    const onReconnect = vi.fn()
    render({ reconnectAttempt: 1, onReconnect })
    const id = vi.mocked(toast.warning).mock.calls[0][1]!.id
    render({ reconnectAttempt: 2, onReconnect })
    const options = vi.mocked(toast.warning).mock.calls[1][1]!
    expect(options).toMatchObject({ id, duration: Infinity, closeButton: true, position: 'top-center' })
    expect(options.description).toContain('第 2 次')
    expect(toast.dismiss).not.toHaveBeenCalledWith(id)
    const action = options.action
    if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('缺少立即重连操作')
    action.onClick!({} as Parameters<NonNullable<typeof action.onClick>>[0])
    expect(onReconnect).toHaveBeenCalledExactlyOnceWith('conv-1')
    render({ onReconnect })
    expect(toast.dismiss).toHaveBeenCalledWith(id)
  })

  it('切换会话会清理旧提示，卸载清理当前提示', () => {
    render({ progressText: '正在同步聊天记录…', reconnectAttempt: 1 })
    const oldId = vi.mocked(toast.loading).mock.calls[0][1]!.id
    const oldReconnectId = vi.mocked(toast.warning).mock.calls[0][1]!.id
    render({ conversationId: 'conv-2', progressText: '正在同步聊天记录…' })
    const nextId = vi.mocked(toast.loading).mock.calls[1][1]!.id
    expect(nextId).not.toBe(oldId)
    expect(toast.dismiss).toHaveBeenCalledWith(oldId)
    expect(toast.dismiss).toHaveBeenCalledWith(oldReconnectId)
    for (const effect of effects) effect.cleanup?.()
    expect(toast.dismiss).toHaveBeenCalledWith(nextId)
  })

  it('同一会话的两个面板使用不同 toast id', () => {
    render({ progressText: '正在同步聊天记录…' })
    const firstId = vi.mocked(toast.loading).mock.calls[0][1]!.id
    effects = []
    vi.mocked(useId).mockReturnValue('panel-2')
    render({ progressText: '正在同步聊天记录…' })
    expect(vi.mocked(toast.loading).mock.calls[1][1]!.id).not.toBe(firstId)
  })

  it('非活动标签不显示全局提示，切走时关掉自己那条', () => {
    render({ progressText: '正在同步聊天记录…' })
    const id = vi.mocked(toast.loading).mock.calls[0][1]!.id
    render({ progressText: '正在同步聊天记录…', active: false })
    expect(toast.dismiss).toHaveBeenCalledWith(id)
    expect(toast.loading).toHaveBeenCalledTimes(1)
    render({ progressText: '正在同步聊天记录…', active: true })
    expect(toast.loading).toHaveBeenCalledTimes(2)
  })

  it('无状态时不弹 toast，重连文案跟随语言', () => {
    render()
    expect(toast.loading).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
    setLanguage('en')
    render({ reconnectAttempt: 1 })
    expect(toast.warning).toHaveBeenCalledWith('Connection lost', expect.objectContaining({
      description: expect.stringContaining('attempt 1'),
    }))
  })
})
