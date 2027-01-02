/**
 * 这条测试在防什么回归：
 *
 * 悬浮命令面板把动作经主进程转给主窗口执行（`dispatchLauncherCommand`）。
 * 主窗口挂载前就到达的命令不能丢（先排队，注册 handler 后补发）；注销后不再投递；
 * handler 抛错 / reject 不能被吞掉导致 unhandled rejection。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dispatchLauncherCommand, setLauncherCommandHandler } from './launcher-command'

const host = { id: 'h1', kind: 'ssh' } as never

describe('launcher-command 分发', () => {
  afterEach(() => {
    setLauncherCommandHandler(null)
    vi.restoreAllMocks()
  })

  it('handler 未注册时排队，注册后补发', () => {
    dispatchLauncherCommand({ type: 'open-conversation', conversationId: 'c1' })
    const handler = vi.fn()
    setLauncherCommandHandler(handler)
    expect(handler).toHaveBeenCalledWith({ type: 'open-conversation', conversationId: 'c1' })
  })

  it('注册后直接投递；注销后不再调用旧 handler', () => {
    const handler = vi.fn()
    setLauncherCommandHandler(handler)
    dispatchLauncherCommand({ type: 'open-host', host })
    expect(handler).toHaveBeenCalledTimes(1)
    setLauncherCommandHandler(null)
    dispatchLauncherCommand({ type: 'workspace-add-dir', path: '/tmp/x' })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('排队上限 8 条：只保留最新的一批', () => {
    for (let i = 0; i < 10; i++) {
      dispatchLauncherCommand({ type: 'run-script', scriptId: `s${i}` })
    }
    const handler = vi.fn()
    setLauncherCommandHandler(handler)
    expect(handler).toHaveBeenCalledTimes(8)
    expect(handler.mock.calls[0]?.[0]).toEqual({ type: 'run-script', scriptId: 's2' })
  })

  it('handler 抛错 / reject 不产生未处理异常', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    setLauncherCommandHandler(() => { throw new Error('boom') })
    expect(() => dispatchLauncherCommand({ type: 'workspace-action', value: 'x' })).not.toThrow()
    setLauncherCommandHandler(async () => { throw new Error('async boom') })
    dispatchLauncherCommand({ type: 'workspace-action', value: 'x' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(error).toHaveBeenCalledTimes(2)
  })
})
