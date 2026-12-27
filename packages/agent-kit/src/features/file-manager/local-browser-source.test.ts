/** 防回归：本地文件管理的耗时动作必须整批入后台任务，不循环前台请求，也不提前报完成。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
const mocks = vi.hoisted(() => ({ start: vi.fn(), op: vi.fn(), info: vi.fn(), success: vi.fn() }))
vi.mock('sonner', () => ({ toast: { info: mocks.info, success: mocks.success } }))
vi.mock('@fizz/i18n', () => ({ t: (text: string) => text }))
vi.mock('@fizz/agent-client/api', () => ({ fileToBase64: vi.fn() }))
vi.mock('@fizz/agent-kit/shared/lib/file-transfer/jobs', () => ({ transferId: () => 'op-id', directoryChanged: vi.fn(), downloadJob: vi.fn(), runTransfer: vi.fn() }))
vi.mock('@fizz/agent-kit/shared/lib/file-transfer/url-downloads', () => ({ registerDownload: vi.fn() }))
import { createLocalBrowserSource } from './local-browser-source'

beforeEach(() => { vi.clearAllMocks(); mocks.start.mockResolvedValue({ taskId: 'op-id' }) })
const source = () => createLocalBrowserSource(() => ({ files: { startOperationTask: mocks.start, op: mocks.op } }) as unknown as AgentApi)
describe('本地后台文件动作适配', () => {
  it.each(['trash', 'delete', 'copy', 'move'] as const)('%s：一批只提交一个后台任务', async op => {
    const input = op === 'copy' || op === 'move' ? { op, paths: ['/a', '/b'], to: '/out' } : { op, paths: ['/a', '/b'] }
    await source().enqueueOperation!(input)
    expect(mocks.start).toHaveBeenCalledExactlyOnceWith({ taskId: 'op-id', operations: ['/a', '/b'].map(path => ({ op, path, ...('to' in input ? { to: input.to } : {}) })) })
    expect(mocks.op).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(mocks.info).toHaveBeenCalledWith('已加入后台任务')
  })
  it('批量重命名、压缩、解压同样托管，返回的是已受理而非已完成', async () => {
    const src = source()
    await src.enqueueOperation!({ op: 'batchRename', paths: ['/a'], base: 'b' })
    await expect(src.compress!(['/a'], '/out.zip')).resolves.toBe(true)
    await expect(src.extract!('/a.zip', '/out')).resolves.toBe(true)
    expect(mocks.start.mock.calls.map(call => call[0].operations)).toEqual([
      [{ op: 'batchRename', paths: ['/a'], base: 'b' }],
      [{ op: 'compress', paths: ['/a'], to: '/out.zip' }],
      [{ op: 'extract', path: '/a.zip', to: '/out' }]
    ])
    expect(mocks.op).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
  })
  it('包内选择项与前缀剥离选项原样进入后台任务，不退回前台解压', async () => {
    const options = { files: ['folder/a.txt', 'folder/sub'], stripPrefix: 'folder' }
    await expect(source().extract!('/a.tar.gz', '/out', options)).resolves.toBe(true)
    expect(mocks.start).toHaveBeenCalledExactlyOnceWith({ taskId: 'op-id', operations: [{ op: 'extract', path: '/a.tar.gz', to: '/out', ...options }] })
    expect(mocks.op).not.toHaveBeenCalled()
  })
  it('提交失败不弹已加入提示，不伪造已完成', async () => {
    mocks.start.mockRejectedValueOnce(new Error('未连接'))
    await expect(source().enqueueOperation!({ op: 'delete', paths: ['/a'] })).rejects.toThrow('未连接')
    expect(mocks.info).not.toHaveBeenCalled()
    expect(mocks.success).not.toHaveBeenCalled()
  })
})
