/** 防回归：协议选择、点击才拉取分片、错误归一化及异步加载中关闭时的完整清理。所有媒体/网络均 mock。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { attachPlayback } from './playback'
import { localSource, networkSource } from '../shared/source'

const mocks = vi.hoisted(() => ({
  hlsSupported: true,
  flvSupported: true,
  hls: vi.fn(),
  flv: vi.fn()
}))

vi.mock('hls.js', () => {
  class Hls {
    static isSupported = () => mocks.hlsSupported
    static Events = { ERROR: 'error', LEVEL_LOADED: 'level' }
    static ErrorTypes = { NETWORK_ERROR: 'network' }
    handlers = new Map<string, (...args: any[]) => void>()
    destroy = vi.fn()
    loadSource = vi.fn()
    attachMedia = vi.fn()
    startLoad = vi.fn()
    stopLoad = vi.fn()
    on = (event: string, handler: (...args: any[]) => void) => this.handlers.set(event, handler)
    constructor() { mocks.hls(this) }
  }
  return { default: Hls }
})
vi.mock('mpegts.js', () => ({
  default: {
    isSupported: () => mocks.flvSupported,
    LoggingControl: { enableAll: true },
    Events: { ERROR: 'error' },
    ErrorTypes: { NETWORK_ERROR: 'network' },
    createPlayer: (...args: unknown[]) => {
      const player = {
        handlers: new Map<string, (...args: any[]) => void>(),
        destroy: vi.fn(), attachMediaElement: vi.fn(), load: vi.fn(), unload: vi.fn(),
        on(event: string, handler: (...args: any[]) => void) { this.handlers.set(event, handler) }
      }
      mocks.flv(player, ...args)
      return player
    }
  }
}))

function fakeVideo(nativeHls = false) {
  const target = new EventTarget()
  return Object.assign(target, {
    src: '', error: null, pause: vi.fn(), load: vi.fn(), removeAttribute: vi.fn(),
    canPlayType: vi.fn(() => nativeHls ? 'maybe' : '')
  }) as unknown as HTMLVideoElement
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.hlsSupported = true
  mocks.flvSupported = true
})

describe('video protocol lifecycle', () => {
  it('uses native HLS when available and clears the element exactly once', () => {
    const video = fakeVideo(true)
    const dispose = attachPlayback(video, networkSource('https://example.com/a.m3u8', 'auto'), { error: vi.fn(), live: vi.fn() })
    expect(video.src).toBe('https://example.com/a.m3u8')
    expect(mocks.hls).not.toHaveBeenCalled()
    dispose()
    dispose()
    expect(video.pause).toHaveBeenCalledTimes(1)
    expect(video.removeAttribute).toHaveBeenCalledWith('src')
  })
  it('does not create engines after the surface has already closed', async () => {
    const dispose = attachPlayback(fakeVideo(), networkSource('https://example.com/a.m3u8', 'auto'), { error: vi.fn(), live: vi.fn() })
    dispose()
    await import('hls.js')
    await Promise.resolve()
    expect(mocks.hls).not.toHaveBeenCalled()
  })
  it('starts HLS once on play, reports live state and never exposes URL details in errors', async () => {
    const video = fakeVideo()
    const events = { error: vi.fn(), live: vi.fn() }
    const dispose = attachPlayback(video, networkSource('https://example.com/a.m3u8?secret=x', 'auto'), events)
    await vi.waitFor(() => expect(mocks.hls).toHaveBeenCalledTimes(1))
    const engine = mocks.hls.mock.calls[0][0]
    expect(engine.startLoad).not.toHaveBeenCalled()
    video.dispatchEvent(new Event('play'))
    video.dispatchEvent(new Event('play'))
    expect(engine.startLoad).toHaveBeenCalledTimes(1)
    engine.handlers.get('level')('level', { details: { live: true } })
    expect(events.live).toHaveBeenCalledWith(true)
    engine.handlers.get('error')('error', { fatal: false, type: 'network' })
    expect(events.error).not.toHaveBeenCalled()
    engine.handlers.get('error')('error', { fatal: true, type: 'network', url: '?secret=x' })
    expect(events.error).toHaveBeenCalledWith('networkError')
    dispose()
    expect(engine.destroy).toHaveBeenCalledTimes(1)
    video.dispatchEvent(new Event('play'))
    expect(engine.startLoad).toHaveBeenCalledTimes(1)
  })
  it.each([true, false])('honors HTTP-FLV live=%s and waits for play before loading', async (live) => {
    const video = fakeVideo()
    const dispose = attachPlayback(video, networkSource('https://example.com/a.flv', 'auto', live), { error: vi.fn(), live: vi.fn() })
    await vi.waitFor(() => expect(mocks.flv).toHaveBeenCalledTimes(1))
    const [engine, input] = mocks.flv.mock.calls[0]
    expect(input.isLive).toBe(live)
    expect(engine.attachMediaElement).toHaveBeenCalledWith(video)
    expect(engine.load).not.toHaveBeenCalled()
    video.dispatchEvent(new Event('play'))
    expect(engine.load).toHaveBeenCalledTimes(1)
    dispose()
    expect(engine.destroy).toHaveBeenCalledTimes(1)
  })
  it('treats local FLV as on-demand and handles unsupported browsers', async () => {
    const events = { error: vi.fn(), live: vi.fn() }
    const dispose = attachPlayback(fakeVideo(), localSource('blob:test', 'a.flv'), events)
    await vi.waitFor(() => expect(mocks.flv).toHaveBeenCalledTimes(1))
    expect(mocks.flv.mock.calls[0][1].isLive).toBe(false)
    dispose()
    mocks.flvSupported = false
    const stop = attachPlayback(fakeVideo(), localSource('blob:test', 'a.flv'), events)
    await vi.waitFor(() => expect(events.error).toHaveBeenCalledWith('unsupportedFlv'))
    expect(mocks.flv).toHaveBeenCalledTimes(1)
    stop()
  })
})
