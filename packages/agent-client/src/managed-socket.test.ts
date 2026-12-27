/** 防回归：断线风暴只排一次重试，旧帧不能续命；前台探测与休眠节流不能误杀。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createManagedSocket } from './managed-socket'
import type { WorkbenchSocket } from './host'

function fakeSocket() {
  let message: Parameters<WorkbenchSocket['onMessage']>[0]
  let drop: () => void
  return {
    send: vi.fn(), close: vi.fn(() => drop()),
    onClose(cb: () => void) { drop = cb; return () => {} },
    onMessage(cb: typeof message) { message = cb; return () => {} },
    frame: () => message('ready', false), drop: () => drop()
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('managed socket', () => {
  it('创建失败与关闭共用退避，业务确认恢复才重置，主动关闭取消重试', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const open = vi.fn(fakeSocket).mockImplementationOnce(() => { throw new Error('offline') })
    const onMessage = vi.fn((_data, _binary, ready) => ready())
    const client = createManagedSocket({ open, onMessage })
    vi.advanceTimersByTime(400)
    const first = client.current!
    first.drop()
    first.drop()
    first.frame()
    vi.advanceTimersByTime(799)
    expect(open).toHaveBeenCalledTimes(2)
    expect(onMessage).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    client.current!.frame()
    client.current!.drop()
    vi.advanceTimersByTime(400)
    expect(open).toHaveBeenCalledTimes(4)
    client.current!.drop()
    client.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('合并前台探测，同毫秒回帧取消超时，旧连接回帧无效，关闭移除监听', () => {
    const events = new EventTarget()
    vi.stubGlobal('window', events)
    const open = vi.fn(fakeSocket)
    const client = createManagedSocket({ open, onMessage: vi.fn(), probeOnResume: true })
    const old = client.current!
    events.dispatchEvent(new Event('focus'))
    events.dispatchEvent(new Event('online'))
    expect(old.send).toHaveBeenCalledOnce()
    old.frame()
    vi.advanceTimersByTime(5000)
    expect(old.close).not.toHaveBeenCalled()
    client.reconnect()
    events.dispatchEvent(new Event('focus'))
    old.frame()
    vi.advanceTimersByTime(5000)
    expect(client.current).toBeUndefined()
    events.dispatchEvent(new Event('online'))
    expect(open).toHaveBeenCalledTimes(3)
    client.close()
    events.dispatchEvent(new Event('focus'))
    expect(open).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('休眠后第一拍补发 ping，不直接断线', () => {
    const client = createManagedSocket({ open: fakeSocket, onMessage: vi.fn() })
    const socket = client.current!
    vi.setSystemTime(Date.now() + 120_000)
    vi.advanceTimersByTime(10_000)
    expect(socket.send).toHaveBeenCalledOnce()
    expect(socket.close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(socket.close).toHaveBeenCalledOnce()
    client.close()
  })
})
