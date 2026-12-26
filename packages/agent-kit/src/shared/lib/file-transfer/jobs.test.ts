/** 防止全局传输清单清空排队项、取消未等清理、URL 下载重复登记或清空后复活。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { AgentApi } from '@fizz/agent-client/api'
import { FM_UPLOAD_INLINE_MAX_BYTES } from '@fizz/contracts/agent-api'
import { createLocalBrowserSource } from '@fizz/agent-kit/features/file-manager/local-browser-source'
import type { AgentStore } from '../stores/agent-store'
import { createTransferSlice, retainRecent } from '../stores/slices/transfer'
import { cancelJob, retryTransfer, runTransfer, type Job } from './jobs'
import { syncDownloads } from './url-downloads'

vi.mock('@fizz/agent-client/api', () => ({ fileToBase64: async () => 'AA==' }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../stores/agent-store', () => ({ useAgentStore: { getState: () => store.getState() } }))
const store = createStore<AgentStore>()((...args) => createTransferSlice(...args) as AgentStore)
const meta = { source: 'file-manager', kind: 'upload', name: 'a', remotePath: '/dir/a', size: 5 } as const
const rows = () => store.getState().transfers
beforeEach(() => { store.setState({ transfers: [] }) })

describe('普通文件传输', () => {
  it('两个并发槽位；排队取消不会启动请求，清空已结束不动运行项', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const run = vi.fn(() => pending)
    const jobs = [1, 2, 3].map(() => runTransfer({ ...meta, run }))
    expect(run).toHaveBeenCalledTimes(2)
    expect(rows()[2].phase).toBe('queued')
    cancelJob(rows()[2].id)
    expect(await jobs[2]).toBe('canceled')
    store.getState().clearFinishedTransfers()
    expect(rows()).toHaveLength(2)
    finish()
    await Promise.all(jobs)
    expect(rows().every((row) => row.status === 'done' && row.done === 5)).toBe(true)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('取消后等上传清理；终态拒绝迟到的进度和成功', async () => {
    let cleanup!: () => void
    const pending = new Promise<void>((resolve) => { cleanup = resolve })
    const result = runTransfer({ ...meta, run: async (signal, report) => {
      report(2)
      await pending
      signal.throwIfAborted()
    } })
    const id = rows()[0].id
    cancelJob(id)
    expect(rows()[0]).toMatchObject({ status: 'active', phase: 'canceling' })
    cleanup()
    expect(await result).toBe('canceled')
    store.getState().patchTransfer(id, { done: 5 })
    store.getState().settleTransfer(id, 'done')
    expect(rows()[0]).toMatchObject({ status: 'canceled', done: 2 })
  })

  it('分片取消等当前片提交再清理；首片冲突不能删除已有文件', async () => {
    const file = { name: 'a', size: FM_UPLOAD_INLINE_MAX_BYTES + 1, slice: vi.fn() } as unknown as File
    const op = vi.fn(async () => ({}))
    const uploadChunk = vi.fn().mockRejectedValueOnce(new Error('409')).mockImplementationOnce(async () => {
      cancelJob(rows()[1].id)
      expect(op).not.toHaveBeenCalled()
    })
    const source = createLocalBrowserSource(() => ({ files: { uploadChunk, op } } as unknown as AgentApi))
    await source.upload!([file], '/dir')
    expect(rows()[0].status).toBe('failed')
    expect(op).not.toHaveBeenCalled()
    await source.upload!([file], '/dir')
    expect(rows()[1].status).toBe('canceled')
    expect(uploadChunk).toHaveBeenCalledTimes(2)
    expect(op).toHaveBeenCalledExactlyOnceWith({ op: 'delete', path: '/dir/a' })
  })

  it('工作区冲突交回确认弹窗，不留下错误徽标', async () => {
    await expect(runTransfer({ ...meta, source: 'workspace', needsConfirmation: () => true,
      run: async () => { throw new Error('409') } })).rejects.toThrow('409')
    expect(rows()).toHaveLength(0)
  })

  it('失败重试使用原任务，清单只保留新的那一条', async () => {
    const run = vi.fn<Job['run']>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    await expect(runTransfer({ ...meta, run })).rejects.toThrow('offline')
    const failed = rows()[0]
    retryTransfer(failed)
    await vi.waitFor(() => expect(rows()[0].status).toBe('done'))
    expect(rows()).toHaveLength(1)
    expect(rows()[0].id).not.toBe(failed.id)
  })

  it('只接回运行中的服务端下载，按结构化字节进度收场，不复活历史', () => {
    const task = { id: 'url1', kind: 'file-download', title: '下载 a', detail: '/dir/a', startedAt: Date.now(),
      status: 'running', cancelable: true, logCount: 0, transferProgress: { done: 3, total: 5 } } as const
    syncDownloads([task])
    syncDownloads([task])
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({ name: 'a', done: 3, size: 5, source: 'url' })
    const finished = { ...task, status: 'done' as const, transferProgress: { done: 5, total: 5 } }
    syncDownloads([finished])
    expect(rows()[0].status).toBe('done')
    const history = Array.from({ length: 120 }, (_, i) => ({ ...rows()[0], endedAt: i }))
    expect(retainRecent([...history, { ...rows()[0], status: 'active' }])).toHaveLength(101)
    store.getState().clearFinishedTransfers()
    syncDownloads([finished])
    expect(rows()).toHaveLength(0)
  })
})
