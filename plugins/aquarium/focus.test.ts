/** 防止切换视图时漏掉专注奖励、重复转发或残留广播订阅。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFocusBridge } from './focus'

describe('专注事件', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('多个视图共享订阅，首个视图关闭后后续视图接手，最后一个关闭时释放', () => {
    const close = vi.fn()
    let deliver!: (data: unknown) => void
    vi.stubGlobal('BroadcastChannel', class {
      close = close
      onmessage?: (event: { data: unknown }) => void
      constructor() { deliver = data => this.onmessage?.({ data }) }
    })
    const subscribe = createFocusBridge(), a = vi.fn(), b = vi.fn()
    const offA = subscribe(a), offB = subscribe(b)
    deliver({ minutes: 5, id: 'break' })
    deliver({ minutes: 25, id: 'a' })
    offA()
    expect(close).not.toHaveBeenCalled()
    deliver({ minutes: 25, id: 'b' })
    offB()
    deliver({ minutes: 25, id: 'c' })
    expect(a.mock.calls).toEqual([['a']])
    expect(b.mock.calls).toEqual([['b']])
    expect(close).toHaveBeenCalledOnce()
  })
  it('不支持广播的环境也能正常卸载', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    expect(createFocusBridge()(vi.fn())).not.toThrow()
  })
})
