// 防回归：GIF 编码结束或页面关闭后，不遗留 gif.js 的空闲 Worker。
import { describe, expect, it, vi } from 'vitest'
import { releaseGifWorkers } from './worker-pool'
describe('GIF worker cleanup', () => {
  it('活动与空闲 Worker 全部释放并清空引用', () => {
    const active = { terminate: vi.fn() }
    const idle = { terminate: vi.fn() }
    const pool = { activeWorkers: [active as unknown as Worker], freeWorkers: [idle as unknown as Worker] }
    releaseGifWorkers(pool)
    expect(active.terminate).toHaveBeenCalledOnce()
    expect(idle.terminate).toHaveBeenCalledOnce()
    expect(pool).toEqual({ activeWorkers: [], freeWorkers: [] })
  })
  it('重复清理和池中重复引用不会重复终止', () => {
    const worker = { terminate: vi.fn() }
    const pool = { activeWorkers: [worker as unknown as Worker], freeWorkers: [worker as unknown as Worker] }
    releaseGifWorkers(pool)
    releaseGifWorkers(pool)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })
})
