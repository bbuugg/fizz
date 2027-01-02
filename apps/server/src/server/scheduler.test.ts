/** 防回归：命令不走模型；触发前落一次性回执；停用停止新调度，重叠触发跳过。全 mock，不启动进程。 */
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskTrigger } from '@fizz/workspace/trigger-types'

const mocks = vi.hoisted(() => ({
  trigger: undefined as TaskTrigger | undefined,
  exec: vi.fn(), mark: vi.fn(), start: vi.fn(), model: vi.fn(), history: vi.fn(), append: vi.fn(), finish: vi.fn(),
  workspace: { id: 'w', path: '/work', remote: undefined as unknown, container: undefined as unknown },
  controller: new AbortController(),
  paths: vi.fn(), fileStat: vi.fn(),
  outcomes: [] as Array<Promise<unknown>>
}))
vi.mock('./state', () => ({
  domain: { getWorkspace: () => mocks.workspace, isWorkspaceDirAvailable: async () => true },
  triggerDomain: { listTriggers: () => [], getTrigger: () => mocks.trigger, markBackgroundTriggered: mocks.mark }
}))
vi.mock('./plugin-models', () => ({ refreshPluginModels: mocks.model }))
vi.mock('node:fs/promises', () => ({ realpath: mocks.paths, stat: mocks.fileStat }))
vi.mock('@fizz/workspace', () => ({ appLog: { error: vi.fn(), warn: vi.fn() }, startTriggerRun: mocks.history }))
vi.mock('@fizz/workspace/git', () => ({ maskRepoUrl: (s: string) => s }))
vi.mock('@fizz/tools', () => ({ createLocalBackend: () => ({ exec: mocks.exec }), resolveShellSpawn: () => ({ shellArgs: ['-lc'] }) }))
vi.mock('./background-tasks', () => ({ startBackgroundTask: (input: { id: string; run: (signal: AbortSignal, log: () => void) => Promise<unknown> }) => {
  mocks.start(input)
  const promise = Promise.resolve().then(() => input.run(mocks.controller.signal, vi.fn())).then(value => ({ detached: false, status: 'done', value }), error => ({ detached: false, status: 'failed', error: String(error) }))
  mocks.outcomes.push(promise)
  return { wait: () => promise }
} }))

import { fireTrigger, fireTriggerNow, startTriggerScheduler, stopTriggerScheduler } from './scheduler'
const flush = async (): Promise<void> => { for (let i = 0; i < 40; i++) await Promise.resolve() }

beforeEach(() => {
  vi.clearAllMocks()
  delete (globalThis as Record<string, unknown>).__FIZZ_TRIGGER_SCHEDULER__
  mocks.outcomes = []
  mocks.controller = new AbortController()
  mocks.paths.mockImplementation(async (path: string) => path)
  mocks.fileStat.mockResolvedValue({ isFile: () => true })
  mocks.history.mockResolvedValue({ append: mocks.append, finish: mocks.finish })
  mocks.finish.mockResolvedValue(undefined)
  mocks.workspace = { id: 'w', path: '/work', remote: undefined, container: undefined }
  mocks.trigger = { id: 't', workspaceId: 'w', name: 'backup', enabled: true, at: 1, createdAt: 1, template: {}, action: { type: 'command', command: 'backup', timeoutMs: 10000, authorized: true } }
  mocks.exec.mockResolvedValue({ reason: 'exit', exitCode: 0, stdout: 'ok', stderr: '' })
})
afterEach(async () => { await stopTriggerScheduler(3_000) })

describe('automation scheduling', () => {
  it('命令直接登记后台任务，先落回执再执行，不需要模型', async () => {
    startTriggerScheduler()
    mocks.exec.mockImplementation(async () => {
      expect(mocks.mark).toHaveBeenCalledWith('t', 'manual-task')
      return { reason: 'exit', exitCode: 0, stdout: 'ok', stderr: '' }
    })
    fireTriggerNow('t', 'manual-task')
    await flush()
    expect(mocks.exec).toHaveBeenCalledTimes(1)
    expect(mocks.model).not.toHaveBeenCalled()
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'manual-task', hardTimeoutMs: 10000, kind: 'automation' }))
  })
  it('同一任务运行中跳过自动触发，手动触发明确拒绝；停止调度不终止已运行任务', async () => {
    let finish!: (value: unknown) => void
    mocks.exec.mockReturnValue(new Promise(resolve => { finish = resolve }))
    startTriggerScheduler()
    fireTrigger('t')
    await flush()
    fireTrigger('t')
    expect(() => fireTriggerNow('t')).toThrow('仍在执行')
    await stopTriggerScheduler(0)
    startTriggerScheduler()
    fireTrigger('t')
    await flush()
    expect(mocks.exec).toHaveBeenCalledTimes(1)
    finish({ reason: 'exit', exitCode: 0, stdout: '', stderr: '' })
    await flush()
  })
  it('调度器停止后不再派发新触发', async () => {
    startTriggerScheduler()
    await stopTriggerScheduler(0)
    fireTrigger('t')
    await flush()
    expect(mocks.start).not.toHaveBeenCalled()
  })
  it('拒绝容器工作区，不在宿主误执行容器任务', async () => {
    mocks.workspace.container = { id: 'container' }
    startTriggerScheduler()
    fireTrigger('t')
    await flush()
    expect(mocks.exec).not.toHaveBeenCalled()
    expect(mocks.mark).not.toHaveBeenCalled()
  })

  it('一次性任务已经有回执不补跑，但允许用户主动重跑', async () => {
    mocks.trigger!.lastTriggeredAt = 10
    startTriggerScheduler()
    fireTrigger('t')
    await flush()
    expect(mocks.exec).not.toHaveBeenCalled()
    fireTriggerNow('t', 'manual-task')
    await flush()
    expect(mocks.exec).toHaveBeenCalledTimes(1)
  })

  it('永久记录 stdout、stderr 和非零退出码，规则删除不参与历史生命周期', async () => {
    mocks.exec.mockImplementation(async (_command, options) => {
      options.onOutput('stdout', 'hello\n')
      options.onOutput('stderr', 'bad\n')
      return { reason: 'exit', exitCode: 7, stdout: 'hello', stderr: 'bad' }
    })
    fireTriggerNow('t', 'history-run')
    await flush()
    expect(mocks.history).toHaveBeenCalledWith('/work', expect.objectContaining({ id: 'history-run', triggerId: 't', source: 'manual' }))
    expect(mocks.append).toHaveBeenCalledWith('stdout', 'hello\n')
    expect(mocks.append).toHaveBeenCalledWith('stderr', 'bad\n')
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', exitCode: 7 }))
  })
  it('脚本与命令共用永久历史，保存解释器、参数及最终执行命令', async () => {
    mocks.trigger!.action = { type: 'script', path: 'job.py', interpreter: 'python', args: ['--mode', 'daily run'], authorized: true, timeoutMs: 10000 }
    fireTriggerNow('t', 'script-run')
    await flush()
    // resolveInside 按宿主平台解析本机路径：POSIX 下是 /work/job.py，Windows 下是 <盘符>:\work\job.py
    const expected = `'python' '${resolve('/work', 'job.py')}' '--mode' 'daily run'`
    expect(mocks.history).toHaveBeenCalledWith('/work', expect.objectContaining({ action: mocks.trigger!.action }))
    expect(mocks.exec).toHaveBeenCalledWith(expected, expect.any(Object))
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'done', exitCode: 0, command: expected }))
  })
  it('用户取消保存取消终态，不误报执行成功或超时', async () => {
    mocks.exec.mockImplementation(async () => {
      mocks.controller.abort()
      return { reason: 'aborted', exitCode: null, stdout: '', stderr: '' }
    })
    fireTriggerNow('t', 'cancel-run')
    await flush()
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'canceled', reason: 'aborted' }))
  })
  it('历史无法创建时不静默执行无记录的命令', async () => {
    mocks.history.mockRejectedValueOnce(new Error('disk full'))
    fireTriggerNow('t', 'history-run')
    await flush()
    expect(mocks.exec).not.toHaveBeenCalled()
    expect(mocks.mark).not.toHaveBeenCalled()
  })
  it('执行超时单独记录，不当作普通退出或用户取消', async () => {
    mocks.exec.mockResolvedValue({ reason: 'timeout', exitCode: null, stdout: '', stderr: '' })
    fireTriggerNow('t', 'timeout-run')
    await flush()
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ status: 'timeout', reason: 'timeout' }))
  })
  it('非零退出记为失败，不报告执行成功', async () => {
    mocks.exec.mockResolvedValue({ reason: 'exit', exitCode: 7, stdout: '', stderr: 'bad' })
    startTriggerScheduler()
    fireTrigger('t')
    await flush()
    await expect(mocks.outcomes[0]).resolves.toMatchObject({ status: 'failed', error: expect.stringContaining('7') })
  })
})
