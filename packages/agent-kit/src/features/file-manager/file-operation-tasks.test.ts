/** 防回归：文件操作终态（含失败/取消的部分结果）必须刷新文件列表与回收站，且不反复刷新。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundTaskView } from '@fizz/contracts/agent-api'
const { changed } = vi.hoisted(() => ({ changed: vi.fn() }))
vi.mock('../../shared/lib/file-transfer/jobs', () => ({ directoryChanged: changed }))
import { syncFileOperationTasks } from './file-operation-tasks'
const task = (status: BackgroundTaskView['status']): BackgroundTaskView => ({
  id: 'op-1', kind: 'file-operation', title: '删除', status, startedAt: 1, cancelable: true, logCount: 0
})
beforeEach(() => { syncFileOperationTasks([]); vi.clearAllMocks() })
describe('文件后台任务同步', () => {
  it('先看到运行中再结束只刷新一次', () => {
    syncFileOperationTasks([task('running')])
    expect(changed).not.toHaveBeenCalled()
    syncFileOperationTasks([task('done')])
    syncFileOperationTasks([task('done')])
    expect(changed).toHaveBeenCalledExactlyOnceWith('*')
  })
  it('快任务首次看到已结束也刷新，失败和取消同样刷新部分结果', () => {
    for (const status of ['done', 'failed', 'canceled'] as const) {
      syncFileOperationTasks([])
      changed.mockClear()
      syncFileOperationTasks([task(status)])
      expect(changed).toHaveBeenCalledExactlyOnceWith('*')
    }
  })
  it('忽略下载等其他任务，多个终态合并一次刷新', () => {
    syncFileOperationTasks([{ ...task('done'), kind: 'file-download' }])
    expect(changed).not.toHaveBeenCalled()
    syncFileOperationTasks([task('done'), { ...task('failed'), id: 'op-2' }])
    expect(changed).toHaveBeenCalledExactlyOnceWith('*')
  })
})
