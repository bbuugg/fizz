/** 防止隔离 IPC 丢失二进制、取消、双向回调，或进程退出后请求永久挂起。全程无真实进程。 */
import { describe, expect, it, vi } from 'vitest'
import { ProcessWire, releaseWireResult, type WireMessage } from './process-wire'

function pair(timeoutMs = 1000) {
  const failures = vi.fn()
  let host!: ProcessWire, child!: ProcessWire
  host = new ProcessWire(message => { void child.receive(structuredClone(message)) }, failures, timeoutMs)
  child = new ProcessWire(message => { void host.receive(structuredClone(message)) }, failures, timeoutMs)
  return { host, child, failures }
}
describe('ProcessWire', () => {
  it('语音会话保留回调和取消信号到 finish，结束后回收双方句柄', async () => {
    const { host, child } = pair()
    const handle = child.expose((signal: AbortSignal, log: () => void) => ({
      feed: () => log(), finish: () => signal.aborted, cancel: () => undefined
    }))
    try {
      const controller = new AbortController()
      const log = vi.fn()
      const session = await host.call(handle, [controller.signal, log])
      await session.feed()
      expect(log).toHaveBeenCalledOnce()
      controller.abort()
      expect(await session.finish()).toBe(true)
      releaseWireResult(session)
      await expect(session.feed()).rejects.toThrow('句柄不存在')
    } finally { host.close(); child.close() }
  })
  it('短调用完成即释放临时取消监听和回调，不耗尽长驻端点配额', async () => {
    const { host, child, failures } = pair()
    const handle = child.expose(async (_signal: AbortSignal, cb: () => Promise<number>) => cb())
    try {
      for (let i = 0; i < 4100; i++) {
        const controller = new AbortController()
        expect(await host.call(handle, [controller.signal, () => i])).toBe(i)
      }
      expect(failures).not.toHaveBeenCalled()
    } finally { host.close(); child.close() }
  })
  it('双向函数调用与 Float32Array 保留类型，返回的会话方法仍可调用', async () => {
    const { host, child } = pair()
    try {
      const handle = child.expose(async (pcm: Float32Array, callback: (n: number) => Promise<number>) => ({
        streaming: true, finish: async () => `${pcm instanceof Float32Array}:${await callback(pcm[0]!)}`
      }))
      const session = await host.call(handle, [new Float32Array([0.5]), (n: number) => n * 2])
      expect(await session.finish()).toBe('true:1')
    } finally { host.close(); child.close() }
  })
  it('AbortSignal 传播；预先取消的信号也保留状态', async () => {
    const { host, child } = pair()
    try {
      let remote!: AbortSignal
      const handle = child.expose((signal: AbortSignal) => { remote = signal; return true })
      const controller = new AbortController()
      await host.call(handle, [controller.signal], undefined, true)
      expect(remote.aborted).toBe(false)
      const firstRemote = remote
      await host.call(handle, [controller.signal], undefined, true)
      expect(remote).toBe(firstRemote)
      controller.abort()
      expect(remote.aborted).toBe(true)
      await host.call(handle, [controller.signal])
      expect(remote.aborted).toBe(true)
    } finally { host.close(); child.close() }
  })
  it('关闭立即拒绝全部在途请求，迟到回包被忽略', async () => {
    const sent: WireMessage[] = []
    const host = new ProcessWire(message => sent.push(message), vi.fn())
    const first = host.call(1, [])
    const second = host.call(2, [])
    const assertions = Promise.all([expect(first).rejects.toThrow('crashed'), expect(second).rejects.toThrow('crashed')])
    host.close(new Error('crashed'))
    await assertions
    await host.receive({ type: 'result', id: sent[0]!.id, value: 'late' })
    await expect(host.call(1, [])).rejects.toThrow('crashed')
  })
  it('即使子进程心跳还活着，不返回的异步调用也有硬期限', async () => {
    vi.useFakeTimers()
    const { host, child, failures } = pair(10)
    try {
      const handle = child.expose(() => new Promise(() => {}))
      const assertion = expect(host.call(handle, [])).rejects.toThrow('超时')
      await vi.advanceTimersByTimeAsync(11)
      await assertion
      expect(failures).toHaveBeenCalledOnce()
    } finally { host.close(); child.close(); vi.useRealTimers() }
  })
})
