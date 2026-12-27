/** 防回归：网关就绪等待的总超时与外部取消同时生效，不能因传入 signal 失去请求超时。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { waitForGateway } from './gateway'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
describe('waitForGateway', () => {
  it('总预算到期会中断卡住的 fetch，即使传入未取消的 signal', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
    })))
    const waiting = waitForGateway('http://localhost/v1', 100, new AbortController().signal)
    const assertion = expect(waiting).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(101)
    await assertion
  })
  it('重试间隔期间取消会立刻结束，不再发起请求', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const fetchMock = vi.fn().mockRejectedValue(new Error('not ready'))
    vi.stubGlobal('fetch', fetchMock)
    const waiting = waitForGateway('http://localhost/v1', 5000, controller.signal)
    const assertion = expect(waiting).rejects.toThrow('user canceled')
    await vi.advanceTimersByTimeAsync(1)
    controller.abort(new Error('user canceled'))
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
