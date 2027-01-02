/**
 * 防回归：统一任务登记表的硬上限、结果正文、脱离轮次与等待语义。
 *
 * 后台任务表是全局进程内单例：每个用例用独立 id，用完关闭 / 清空已结束任务。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cancelBackgroundTask,
  clearFinishedBackgroundTasks,
  getBackgroundTaskDetail,
  listBackgroundTasks,
  startBackgroundTask,
  stopSessionSubagents,
  waitForBackgroundTasks
} from './background-tasks'
import { clearConversationNotices, consumeConversationNotice } from './conversation-notices'

afterEach(() => {
  clearFinishedBackgroundTasks()
  clearConversationNotices()
  vi.useRealTimers()
})

describe('background-tasks · 硬上限与结果', () => {
  it('提交后的备份清理不可取消，取消请求等待并返回真实终态', async () => {
    let release!: () => void
    const cleanup = new Promise<void>(resolve => { release = resolve })
    const handle = startBackgroundTask({
      id: 'install-commit', kind: 'plugin-install', title: 'install',
      run: async (signal, _log, _report, commit) => {
        commit()
        await cleanup
        signal.throwIfAborted()
      }
    })
    const canceled = handle.cancel()
    release()
    expect(handle.view().cancelable).toBe(false)
    expect((await canceled)?.status).toBe('done')
  })

  it('到硬上限杀任务并标成 failed + [hard timeout]，与用户取消区分', async () => {
    vi.useFakeTimers()
    const handle = startBackgroundTask({
      id: 'hard-timeout-test',
      kind: 'agent-command',
      title: 'slow',
      hardTimeoutMs: 60_000,
      run: async (signal) => {
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
        throw new Error('aborted')
      }
    })
    await vi.advanceTimersByTimeAsync(60_000)
    const view = handle.view()
    expect(view.status).toBe('failed')
    expect(view.error).toContain('[hard timeout]')
    expect(handle.cancel).toBeTypeOf('function')
  })

  it('到硬上限终止时仍保留任务体返回的结果正文', async () => {
    vi.useFakeTimers()
    const handle = startBackgroundTask({
      id: 'hard-timeout-result-test',
      kind: 'agent-command',
      title: 'slow with output',
      hardTimeoutMs: 60_000,
      run: async (signal) => {
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
        return { result: '最后几行输出' }
      }
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(handle.view().status).toBe('failed')
    expect(handle.view().error).toContain('[hard timeout]')
    expect(handle.view().hasResult).toBe(true)
    expect(getBackgroundTaskDetail('hard-timeout-result-test')?.result).toBe('最后几行输出')
  })

  it('完成后的结果正文进详情，列表只带 hasResult', async () => {
    const handle = startBackgroundTask({
      id: 'result-test',
      kind: 'subagent',
      title: '侦察',
      sessionId: 'sess-1',
      attachedToTurn: true,
      run: async () => ({ result: '找到了入口', status: 'done' })
    })
    await waitForBackgroundTasks(['result-test'], 'all', 1_000)
    const view = listBackgroundTasks().find((item) => item.id === 'result-test')
    expect(view?.status).toBe('done')
    expect(view?.hasResult).toBe(true)
    expect(getBackgroundTaskDetail('result-test')?.result).toBe('找到了入口')
    expect(handle.isAttachedToTurn()).toBe(true)
  })

  it('detach 只解除附着，任务继续跑并最终保留结果', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const handle = startBackgroundTask({
      id: 'detach-test',
      kind: 'subagent',
      title: '长任务',
      sessionId: 'sess-2',
      attachedToTurn: true,
      run: async () => {
        await gate
        return { result: '后台结论' }
      }
    })
    expect(handle.isAttachedToTurn()).toBe(true)
    expect(handle.view().attachedToTurn).toBe(true)
    handle.detach()
    expect(handle.isAttachedToTurn()).toBe(false)
    expect(handle.view().attachedToTurn).toBe(false)
    expect(handle.view().status).toBe('running')
    release()
    await waitForBackgroundTasks(['detach-test'], 'all', 1_000)
    expect(handle.view().status).toBe('done')
    expect(getBackgroundTaskDetail('detach-test')?.result).toBe('后台结论')
  })

  it('waitForBackgroundTasks：不存在的 id 视为已结束，不会吊住等待方', async () => {
    const started = Date.now()
    await waitForBackgroundTasks(['missing-id'], 'all', 10_000)
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('waitForBackgroundTasks：等待方中止立刻返回，后台任务继续运行并保留结果', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    let release!: () => void
    const taskGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const handle = startBackgroundTask({
      id: 'wait-abort-test',
      kind: 'agent-command',
      title: '长命令',
      run: async () => {
        await taskGate
        return { result: '仍然跑完了' }
      }
    })
    const pending = waitForBackgroundTasks(['wait-abort-test'], 'all', 60_000, controller.signal)
    controller.abort()
    await pending
    expect(handle.view().status).toBe('running')

    release()
    await waitForBackgroundTasks(['wait-abort-test'], 'all', 1_000)
    expect(handle.view().status).toBe('done')
    expect(getBackgroundTaskDetail('wait-abort-test')?.result).toBe('仍然跑完了')
  })

  it('waitForBackgroundTasks：已中止的信号不登记等待者直接返回', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    controller.abort()
    await waitForBackgroundTasks(['wait-abort-pretest'], 'all', 60_000, controller.signal)
  })

  it('取消等任务收场后才回到 canceled', async () => {
    let cleaned = false
    const handle = startBackgroundTask({
      id: 'cancel-test',
      kind: 'agent-command',
      title: '长命令',
      run: async (signal) => {
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
        cleaned = true
        throw new Error('aborted')
      }
    })
    const view = await cancelBackgroundTask('cancel-test')
    expect(cleaned).toBe(true)
    expect(view?.status).toBe('canceled')
    expect(handle.view().status).toBe('canceled')
  })
})

describe('background-tasks · 后台子智能体完成通知', () => {
  it('脱离轮次的子智能体 done / failed 都入队通知', async () => {
    startBackgroundTask({
      id: 'notice-done',
      kind: 'subagent',
      title: '侦察',
      detail: '找入口',
      sessionId: 'sess-notice',
      attachedToTurn: false,
      run: async () => ({ result: '找到了入口', status: 'done' })
    })
    await waitForBackgroundTasks(['notice-done'], 'all', 1_000)
    expect(consumeConversationNotice('subagent', 'notice-done', 'sess-notice')).toBe(true)
    expect(consumeConversationNotice('subagent', 'notice-done', 'sess-notice')).toBe(false)

    startBackgroundTask({
      id: 'notice-failed',
      kind: 'subagent',
      title: '验证',
      sessionId: 'sess-notice',
      attachedToTurn: false,
      run: async () => ({ status: 'failed', error: '命令失败' })
    })
    await waitForBackgroundTasks(['notice-failed'], 'all', 1_000)
    expect(consumeConversationNotice('subagent', 'notice-failed', 'sess-notice')).toBe(true)
  })

  it('附着当前轮次与已取消的任务不入队通知；后台命令按 command 入队', async () => {
    startBackgroundTask({
      id: 'notice-attached',
      kind: 'subagent',
      title: '前台',
      sessionId: 'sess-skip',
      attachedToTurn: true,
      run: async () => ({ result: 'ok' })
    })
    await waitForBackgroundTasks(['notice-attached'], 'all', 1_000)
    expect(consumeConversationNotice('subagent', 'notice-attached', 'sess-skip')).toBe(false)

    startBackgroundTask({
      id: 'notice-canceled',
      kind: 'subagent',
      title: '取消',
      sessionId: 'sess-skip',
      attachedToTurn: false,
      run: async (signal) => {
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
        throw new Error('aborted')
      }
    })
    await cancelBackgroundTask('notice-canceled')
    expect(consumeConversationNotice('subagent', 'notice-canceled', 'sess-skip')).toBe(false)

    startBackgroundTask({
      id: 'notice-command',
      kind: 'agent-command',
      title: '长命令',
      sessionId: 'sess-skip',
      attachedToTurn: false,
      run: async () => ({ result: 'done' })
    })
    await waitForBackgroundTasks(['notice-command'], 'all', 1_000)
    expect(consumeConversationNotice('subagent', 'notice-command', 'sess-skip')).toBe(false)
    expect(consumeConversationNotice('command', 'notice-command', 'sess-skip')).toBe(true)
  })

  it('后台命令完成 / 失败都按 command 入队通知', async () => {
    startBackgroundTask({
      id: 'cmd-notice-done',
      kind: 'agent-command',
      title: '构建',
      detail: 'npm run build',
      sessionId: 'sess-cmd',
      attachedToTurn: false,
      run: async () => ({ result: '构建成功' })
    })
    startBackgroundTask({
      id: 'cmd-notice-failed',
      kind: 'agent-command',
      title: '测试',
      sessionId: 'sess-cmd',
      attachedToTurn: false,
      run: async () => ({ status: 'failed', error: '退出码 1', result: 'FAIL' })
    })
    await waitForBackgroundTasks(['cmd-notice-done', 'cmd-notice-failed'], 'all', 1_000)
    expect(consumeConversationNotice('command', 'cmd-notice-done', 'sess-cmd')).toBe(true)
    expect(consumeConversationNotice('command', 'cmd-notice-failed', 'sess-cmd')).toBe(true)
    expect(consumeConversationNotice('subagent', 'cmd-notice-done', 'sess-cmd')).toBe(false)
  })
})

describe('background-tasks · 手动停止会话收子智能体', () => {
  it('stopSessionSubagents 只中止本会话子智能体，不碰后台命令与其它会话，且不入队完成通知', async () => {
    const hang = (id: string, kind: string, sessionId: string) =>
      startBackgroundTask({
        id,
        kind,
        title: id,
        sessionId,
        attachedToTurn: false,
        run: async (signal) => {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve()
            else signal.addEventListener('abort', () => resolve(), { once: true })
          })
          throw new Error('aborted')
        }
      })
    const sub = hang('stop-sub', 'subagent', 'sess-stop')
    const cmd = hang('stop-cmd', 'agent-command', 'sess-stop')
    const other = hang('stop-other', 'subagent', 'sess-other')

    expect(stopSessionSubagents('sess-stop')).toBe(1)
    await waitForBackgroundTasks(['stop-sub'], 'all', 1_000)
    expect(sub.view().status).toBe('canceled')
    expect(cmd.view().status).toBe('running')
    expect(other.view().status).toBe('running')
    expect(consumeConversationNotice('subagent', 'stop-sub', 'sess-stop')).toBe(false)

    await cancelBackgroundTask('stop-cmd')
    await cancelBackgroundTask('stop-other')
  })
})
