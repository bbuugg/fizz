// 防止原生游戏退出后遗留帧循环、定时器、全局监听及 GPU / 音频资源；迟到回调不能复活已卸载游戏。
import { describe, expect, it, vi } from 'vitest'
import { GameResources } from './resources'

describe('GameResources', () => {
  it('取消已登记资源，逆序清理且重复销毁无副作用', () => {
    const resources = new GameResources()
    const first = vi.fn()
    const last = vi.fn()
    resources.own(first)
    resources.own(last)
    resources.dispose()
    resources.dispose()
    expect(first).toHaveBeenCalledOnce()
    expect(last).toHaveBeenCalledOnce()
    expect(last.mock.invocationCallOrder[0]).toBeLessThan(first.mock.invocationCallOrder[0]!)
  })

  it('一个资源清理失败不阻断其余清理', () => {
    const resources = new GameResources()
    const cleanup = vi.fn()
    resources.own(cleanup)
    resources.own(() => { throw new Error('already closed') })
    expect(() => resources.dispose()).not.toThrow()
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('销毁后登记的迟到资源立即清理', () => {
    const resources = new GameResources()
    resources.dispose()
    const late = vi.fn()
    resources.own(late)
    expect(late).toHaveBeenCalledOnce()
    expect(resources.active).toBe(false)
  })

  it('移除监听并阻止手里仍持有的旧回调运行', () => {
    const resources = new GameResources()
    const target = new EventTarget()
    const listener = vi.fn()
    resources.listen(target, 'tick', listener)
    target.dispatchEvent(new Event('tick'))
    resources.dispose()
    target.dispatchEvent(new Event('tick'))
    expect(listener).toHaveBeenCalledOnce()
  })

  it('完成的临时资源可以解除登记，避免长局游戏持续累积清理函数', () => {
    const resources = new GameResources()
    const cleanup = vi.fn()
    const release = resources.own(cleanup)
    release()
    resources.dispose()
    expect(cleanup).not.toHaveBeenCalled()
  })
})
