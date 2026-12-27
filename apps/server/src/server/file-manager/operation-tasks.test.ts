/** 防回归：文件批量操作必须服务端托管、串行执行，单项失败继续，取消等待当前项收场。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StartBackgroundTaskInput } from '../background-tasks'

const mocks = vi.hoisted(() => ({ runOp: vi.fn(), start: vi.fn(), getTask: vi.fn() }))
vi.mock('./ops', () => ({ runOp: mocks.runOp }))
vi.mock('./paths', () => ({ assertEntryName: (name: string) => name.trim() }))
vi.mock('../background-tasks', () => ({ startBackgroundTask: mocks.start, getBackgroundTask: mocks.getTask }))
import { startFileOperationTask, validateFileOperationTask } from './operation-tasks'

beforeEach(() => {
  vi.resetAllMocks()
  mocks.runOp.mockResolvedValue({})
  mocks.start.mockReturnValue({ id: 'task-1' })
})

function execute(operations: unknown[], controller = new AbortController()) {
  startFileOperationTask(validateFileOperationTask({ taskId: 'task-1', operations }))
  const task = mocks.start.mock.calls[0][0] as StartBackgroundTaskInput
  const log = vi.fn()
  const report = vi.fn()
  return { task, log, report, promise: task.run(controller.signal, log, report, vi.fn()) }
}

describe('文件操作后台任务', () => {
  it('拒绝缺少 id、非法动作和畸形参数，不创建任务', () => {
    for (const input of [null, {}, { taskId: 'x', operations: [] },
      { taskId: 'x', operations: [{ op: 'write', path: '/a', content: 'x' }] },
      { taskId: 'x', operations: [{ op: 'copy', path: '/a' }] },
      { taskId: 'x', operations: [{ op: 'batchRename', paths: [null], base: 'b' }] }]) {
      expect(() => validateFileOperationTask(input)).toThrow()
    }
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('同一任务 id 重试不重新执行，也不能覆盖其他种类的任务', () => {
    const existing = { view: () => ({ kind: 'file-operation' }) }
    mocks.getTask.mockReturnValue(existing)
    const input = validateFileOperationTask({ taskId: 'task-1', operations: [{ op: 'delete', path: '/a' }] })
    expect(startFileOperationTask(input)).toBe(existing)
    expect(mocks.start).not.toHaveBeenCalled()
    mocks.getTask.mockReturnValue({ view: () => ({ kind: 'git-clone' }) })
    expect(() => startFileOperationTask(input)).toThrow('已被其他任务占用')
  })

  it('一批只创建一个全局任务，逐项记录进度和结果', async () => {
    const ops = [{ op: 'delete', path: '/a' }, { op: 'delete', path: '/b' }]
    const { task, promise, report, log } = execute(ops)
    await expect(promise).resolves.toMatchObject({ status: 'done' })
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(task).toMatchObject({ id: 'task-1', kind: 'file-operation' })
    expect(task.sessionId).toBeUndefined()
    expect(mocks.runOp.mock.calls.map(call => call[0])).toEqual(ops)
    expect(report.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('/a'))
  })

  it('单项失败继续后续项目，最终标记失败并保留成功数量', async () => {
    mocks.runOp.mockRejectedValueOnce(new Error('无权限'))
    const { promise, log } = execute([{ op: 'delete', path: '/a' }, { op: 'delete', path: '/b' }])
    await expect(promise).resolves.toMatchObject({ status: 'failed', error: expect.stringContaining('无权限'), result: expect.stringContaining('1') })
    expect(mocks.runOp).toHaveBeenCalledTimes(2)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('无权限'), 'error')
  })

  it('取消不提前结束当前磁盘操作，收场后不再执行下一项', async () => {
    const controller = new AbortController()
    let finish!: () => void
    mocks.runOp.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    const { promise, log } = execute([{ op: 'move', path: '/a', to: '/dest' }, { op: 'move', path: '/b', to: '/dest' }], controller)
    await vi.waitFor(() => expect(mocks.runOp).toHaveBeenCalledTimes(1))
    controller.abort()
    let settled = false
    void promise.then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    finish()
    await expect(promise).resolves.toMatchObject({ status: 'canceled' })
    expect(mocks.runOp).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('已完成 1'))
  })

  it('批量重命名分项执行并保留扩展名和编号，清空沿用完整清理语义', async () => {
    const { promise } = execute([{ op: 'batchRename', paths: ['/dir/a.txt', '/dir/.env'], base: '新名称' }, { op: 'emptyTrash' }])
    await promise
    expect(mocks.runOp.mock.calls.map(call => call[0])).toEqual([
      { op: 'rename', path: '/dir/a.txt', name: '新名称 (1).txt' },
      { op: 'rename', path: '/dir/.env', name: '新名称 (2)' },
      { op: 'emptyTrash' }
    ])
  })

  it('选择解压选项、取消信号和日志传到执行层，非法路径在登记前拒绝', async () => {
    const operation = { op: 'extract', path: '/a.tar.gz', to: '/out', files: ['folder/a.txt'], stripPrefix: 'folder' }
    const controller = new AbortController()
    const { promise, log } = execute([operation], controller)
    await promise
    expect(mocks.runOp).toHaveBeenCalledWith(operation, { signal: controller.signal, log })
    expect(() => validateFileOperationTask({ taskId: 'x', operations: [{ ...operation, files: ['../secret'] }] })).toThrow()
    expect(() => validateFileOperationTask({ taskId: 'x', operations: [{ ...operation, files: [] }] })).toThrow()
  })

  it('压缩和解压的补充结果进入日志，不静默丢弃跳过数量', async () => {
    mocks.runOp.mockResolvedValueOnce({ skipped: 3 }).mockResolvedValueOnce({ message: '已解出 4 个文件' })
    const { promise, log } = execute([{ op: 'compress', paths: ['/a'], to: '/a.zip' }, { op: 'extract', path: '/a.zip', to: '/out' }])
    await promise
    expect(log).toHaveBeenCalledWith(expect.stringContaining('跳过 3'), 'warn')
    expect(log).toHaveBeenCalledWith('已解出 4 个文件')
  })
})
