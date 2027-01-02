/** 防回归：播放器弹层卸载再打开会替换 canvas；绘制循环必须跟随当前节点而非已卸载节点。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startWaveform } from './waveform'

function canvasFixture() {
  const pen = { clearRect: vi.fn(), fillRect: vi.fn(), fillStyle: '' }
  const node = { clientWidth: 80, width: 160, height: 40, getContext: () => pen } as unknown as HTMLCanvasElement
  return { node, pen }
}
function animationFixture() {
  let next = 0
  const frames = new Map<number, FrameRequestCallback>()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(++next, cb); return next })
  const cancel = vi.fn((id: number) => frames.delete(id))
  vi.stubGlobal('cancelAnimationFrame', cancel)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('getComputedStyle', () => ({ color: '#fff' }))
  const meter = { fftSize: 8, getFloatTimeDomainData: (data: Float32Array) => data.fill(0.5) } as unknown as AnalyserNode
  return {
    meter, cancel, frames,
    tick(now: number) {
      const pending = [...frames.values()]
      frames.clear()
      pending.forEach(cb => cb(now))
    }
  }
}
afterEach(() => vi.unstubAllGlobals())

describe('波形画布生命周期', () => {
  it('卸载时停止画旧节点，重新挂载后画新节点', () => {
    const animation = animationFixture()
    const first = canvasFixture()
    const second = canvasFixture()
    const canvas: { current: HTMLCanvasElement | null } = { current: first.node }
    const stop = startWaveform(canvas, animation.meter)
    animation.tick(0)
    expect(first.pen.clearRect).toHaveBeenCalledOnce()
    canvas.current = null
    animation.tick(40)
    expect(first.pen.clearRect).toHaveBeenCalledOnce()
    canvas.current = second.node
    animation.tick(80)
    expect(second.pen.clearRect).toHaveBeenCalledOnce()
    expect(first.pen.clearRect).toHaveBeenCalledOnce()
    stop?.()
    expect(animation.cancel).toHaveBeenCalledOnce()
    expect(animation.frames.size).toBe(0)
  })

  it('启动时尚无画布，后续挂载仍能绘制', () => {
    const animation = animationFixture()
    const target = canvasFixture()
    const canvas: { current: HTMLCanvasElement | null } = { current: null }
    const stop = startWaveform(canvas, animation.meter)
    animation.tick(0)
    canvas.current = target.node
    animation.tick(40)
    expect(target.pen.clearRect).toHaveBeenCalledOnce()
    stop?.()
  })
})
