/** 防回归：GitPanel 卸载后任务结果仍可取回；取消立刻停 loading；请求挂住也能到终态。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
import {
  cancelCommitMessageJob,
  clearCommitMessageJob,
  getCommitMessageJob,
  startCommitMessageJob,
  subscribeCommitMessageJob
} from './commit-message-job'

function fakeApi(overrides: Partial<Record<'generateGitCommitMessage' | 'getBackgroundTask' | 'cancelBackgroundTask', unknown>>) {
  return {
    generateGitCommitMessage: vi.fn(() => new Promise(() => undefined)),
    getBackgroundTask: vi.fn(),
    cancelBackgroundTask: vi.fn(async () => ({ tasks: [] })),
    ...overrides
  } as unknown as AgentApi
}

function input(workspaceId: string) {
  return { workspaceId, configId: 'config', modelId: 'model', conversationId: 'conv' }
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('等待状态超时')
}

describe('commit-message-job', () => {
  it('POST 挂住时由后台任务详情收场，结果保留给重开的面板', async () => {
    const key = 'ws-poll'
    const detail = { task: { id: 't', status: 'running' }, logs: [] }
    const api = fakeApi({
      getBackgroundTask: vi.fn()
        .mockResolvedValueOnce(detail)
        .mockResolvedValueOnce({ task: { id: 't', status: 'done' }, logs: [], result: 'feat: test' })
    })
    startCommitMessageJob(key, api, input('ws-poll'), { pollMs: 5, timeoutMs: 500 })
    await waitUntil(() => getCommitMessageJob(key)?.status === 'done')
    expect(getCommitMessageJob(key)?.message).toBe('feat: test')
    clearCommitMessageJob(key, getCommitMessageJob(key)!.taskId)
    expect(getCommitMessageJob(key)).toBeUndefined()
  })

  it('取消失效的长时间生成时立刻变 canceled，不等服务端收场', async () => {
    const key = 'ws-cancel'
    let releaseCancel!: () => void
    const api = fakeApi({
      cancelBackgroundTask: vi.fn(() => new Promise<void>((resolve) => { releaseCancel = resolve }))
    })
    startCommitMessageJob(key, api, input('ws-cancel'), { pollMs: 50, timeoutMs: 5000 })
    const pending = cancelCommitMessageJob(key, api)
    expect(getCommitMessageJob(key)?.status).toBe('canceled')
    releaseCancel()
    await pending
  })

  it('服务端任务一直 running 时客户端兜底期限也会判失败并请求取消', async () => {
    const key = 'ws-timeout'
    const api = fakeApi({
      getBackgroundTask: vi.fn(async () => ({ task: { id: 't', status: 'running' }, logs: [] }))
    })
    const events: string[] = []
    const unsubscribe = subscribeCommitMessageJob(key, () => events.push(getCommitMessageJob(key)?.status ?? 'none'))
    startCommitMessageJob(key, api, input('ws-timeout'), { pollMs: 5, timeoutMs: 25 })
    await waitUntil(() => getCommitMessageJob(key)?.status === 'failed')
    expect(getCommitMessageJob(key)?.error).toContain('超时')
    expect(api.cancelBackgroundTask).toHaveBeenCalled()
    expect(events).toContain('failed')
    unsubscribe()
  })

  it('POST 直接成功时不依赖轮询', async () => {
    const key = 'ws-direct'
    const api = fakeApi({
      generateGitCommitMessage: vi.fn(async () => ({ message: 'fix: direct' }))
    })
    startCommitMessageJob(key, api, input('ws-direct'), { pollMs: 50, timeoutMs: 500 })
    await waitUntil(() => getCommitMessageJob(key)?.status === 'done')
    expect(getCommitMessageJob(key)?.message).toBe('fix: direct')
  })
})
