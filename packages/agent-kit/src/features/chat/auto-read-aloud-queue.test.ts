/**
 * 这条测试在防什么回归：
 * 1. 自动朗读退回「上一段播完才开始合成下一段」导致段间明显停顿；
 * 2. 设置预取段数后不生效、调小后多余预取还在跑、stop 后预取迟到音频又播出来；
 * 3. 预取失败或切换 provider 时把段丢掉 / 用错音色。
 */
import { describe, expect, it, vi } from 'vitest'
import type { TtsPlaybackCheckpoint } from '@fizz/agent-client/tts'
import { AutoReadAloudQueue, type AutoReadAloudQueueItem } from './auto-read-aloud-queue'

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))
const abortError = (): Error => Object.assign(new Error('朗读已停止'), { name: 'AbortError' })

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function createHarness(options?: { prefetchCount?: number; providerId?: string; prefetchable?: boolean }) {
  let prefetchCount = options?.prefetchCount ?? 1
  let providerId = options?.providerId ?? 'plugin:a:b'
  const prefetchable = options?.prefetchable ?? true

  const prepareDeferreds = new Map<string, Deferred<string>>()
  const prepareHistory: Array<{ key: string; provider: string; d: Deferred<string>; signal: AbortSignal }> = []
  const prepareSignals = new Map<string, AbortSignal>()
  const playDeferreds = new Map<string, Deferred<void>>()
  const directDeferreds = new Map<string, Deferred<void>>()
  const prepareProviders = new Map<string, string>()
  const prepareCalls: string[] = []
  const playPreparedCalls: string[] = []
  const speakDirectCalls: string[] = []
  const playPreparedResumes: Array<TtsPlaybackCheckpoint | undefined> = []
  const speakDirectResumes: Array<TtsPlaybackCheckpoint | undefined> = []
  const stopPlayback = vi.fn()
  const pausePlayback = vi.fn(() => pauseCheckpoint)
  let pauseCheckpoint: TtsPlaybackCheckpoint | null = null
  const activeChanges: Array<string | null> = []

  const queue = new AutoReadAloudQueue<string>({
    prepare: (item, provider, signal) => {
      prepareCalls.push(item.key)
      prepareProviders.set(item.key, provider)
      prepareSignals.set(item.key, signal)
      const d = deferred<string>()
      prepareDeferreds.set(item.key, d)
      prepareHistory.push({ key: item.key, provider, d, signal })
      return d.promise
    },
    playPrepared: (prepared, signal, resume) => {
      playPreparedCalls.push(prepared)
      playPreparedResumes.push(resume)
      const d = deferred<void>()
      playDeferreds.set(prepared, d)
      signal.addEventListener('abort', () => d.reject(abortError()), { once: true })
      return d.promise
    },
    speakDirect: (item: AutoReadAloudQueueItem, _provider, signal, resume) => {
      speakDirectCalls.push(item.key)
      speakDirectResumes.push(resume)
      const d = deferred<void>()
      directDeferreds.set(item.key, d)
      signal.addEventListener('abort', () => d.reject(abortError()), { once: true })
      return d.promise
    },
    isPrefetchable: () => prefetchable,
    getProviderId: () => providerId,
    getPrefetchCount: () => prefetchCount,
    pausePlayback,
    stopPlayback,
    onActiveChange: (key) => { activeChanges.push(key) }
  })

  return {
    queue, stopPlayback, pausePlayback, activeChanges, prepareCalls, playPreparedCalls, speakDirectCalls,
    playPreparedResumes, speakDirectResumes, prepareSignals, prepareProviders, prepareHistory,
    setPrefetchCount(next: number) { prefetchCount = next; queue.syncSettings() },
    setProviderId(next: string) { providerId = next; queue.syncSettings() },
    setPauseCheckpoint(next: TtsPlaybackCheckpoint | null) { pauseCheckpoint = next },
    resolvePrepare(key: string, value = key) { prepareDeferreds.get(key)?.resolve(value) },
    rejectPrepare(key: string, error: unknown = new Error('tts down')) { prepareDeferreds.get(key)?.reject(error) },
    finishPlayPrepared(value: string) { playDeferreds.get(value)?.resolve() },
    finishDirect(key: string) { directDeferreds.get(key)?.resolve() }
  }
}

describe('AutoReadAloudQueue 预取播放', () => {
  it('播放当前段时已并行预合成后续段；当前段播完直接播备好的音频', async () => {
    const h = createHarness({ prefetchCount: 2 })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    h.queue.enqueue('第三段', 'k3')
    h.queue.enqueue('第四段', 'k4')
    await tick()
    // k1 进入播放准备，队列里还剩 k2/k3/k4，预取窗口大小 2 → 只预取 k2、k3
    expect(h.prepareCalls).toEqual(['k1', 'k2', 'k3'])

    h.resolvePrepare('k1')
    h.resolvePrepare('k2')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])
    // k3 即使也已合成好，也要等 k1 播完
    h.resolvePrepare('k3')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])

    h.finishPlayPrepared('k1')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'k2'])
    // k2 开播，预取窗口滑动给 k4
    expect(h.prepareCalls).toEqual(['k1', 'k2', 'k3', 'k4'])
    expect(h.speakDirectCalls).toEqual([])

    h.finishPlayPrepared('k2')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'k2', 'k3'])
    // k4 尚未合成完：等它自己的预取结果，不重新发一遍合成
    h.finishPlayPrepared('k3')
    await tick()
    expect(h.speakDirectCalls).toEqual([])
    h.resolvePrepare('k4')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'k2', 'k3', 'k4'])
  })

  it('播放途中才完成的新段会立即开始预取', async () => {
    const h = createHarness({ prefetchCount: 1 })
    h.queue.enqueue('第一段', 'k1')
    await tick()
    expect(h.prepareCalls).toEqual(['k1'])
    h.queue.enqueue('第二段', 'k2')
    // 不用等 k1 播完或合成完，k2 入队后即启动预取（不等任何播放完成回调）
    await tick()
    expect(h.prepareCalls).toEqual(['k1', 'k2'])
  })

  it('预取段数为 0 时不预取后续段，当前段仍走可保存 prepared 的准备路径', async () => {
    const h = createHarness({ prefetchCount: 0 })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    await tick()
    // 只准备当前段，不预取后面的 k2
    expect(h.prepareCalls).toEqual(['k1'])
    expect(h.speakDirectCalls).toEqual([])
    h.resolvePrepare('k1')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])
    h.finishPlayPrepared('k1')
    await tick()
    expect(h.prepareCalls).toEqual(['k1', 'k2'])
    expect(h.playPreparedCalls).toEqual(['k1'])
    h.resolvePrepare('k2')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'k2'])
  })

  it('预取段数为 0 时暂停恢复复用已准备的当前段，不重新合成', async () => {
    const h = createHarness({ prefetchCount: 0 })
    h.queue.enqueue('第一段', 'k1')
    await tick()
    h.resolvePrepare('k1')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])
    h.setPauseCheckpoint({ seconds: 2 })
    h.queue.pause()
    h.queue.resume()
    await tick()
    expect(h.prepareCalls).toEqual(['k1'])
    expect(h.playPreparedCalls).toEqual(['k1', 'k1'])
    expect(h.playPreparedResumes).toEqual([undefined, { seconds: 2 }])
  })

  it('设置调小预取段数只取消后续超出窗口的预取，不动正在播的当前段', async () => {
    const h = createHarness({ prefetchCount: 3 })
    for (const key of ['k1', 'k2', 'k3', 'k4']) h.queue.enqueue(key, key)
    await tick()
    expect(h.prepareCalls).toEqual(['k1', 'k2', 'k3', 'k4'])

    h.setPrefetchCount(1)
    expect(h.prepareSignals.get('k1')?.aborted).toBe(false)
    expect(h.prepareSignals.get('k2')?.aborted).toBe(false)
    expect(h.prepareSignals.get('k3')?.aborted).toBe(true)
    expect(h.prepareSignals.get('k4')?.aborted).toBe(true)
  })

  it('stop 取消未完成的预取与播放，迟到合成结果不会播放', async () => {
    const h = createHarness({ prefetchCount: 2 })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    await tick()
    h.queue.stop()
    expect(h.stopPlayback).toHaveBeenCalledTimes(1)
    expect(h.prepareSignals.get('k2')?.aborted).toBe(true)
    h.resolvePrepare('k1')
    h.resolvePrepare('k2')
    await tick()
    expect(h.playPreparedCalls).toEqual([])
  })

  it('预取失败时回退普通合成播放，不丢段也不卡住后续段', async () => {
    const h = createHarness({ prefetchCount: 1 })
    for (const key of ['k1', 'k2', 'k3']) h.queue.enqueue(key, key)
    await tick()
    h.rejectPrepare('k2')
    h.resolvePrepare('k1')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])

    h.finishPlayPrepared('k1')
    await tick()
    // k2 预取失败 → 回退 speakDirect，不会重试预取或直接跳过
    expect(h.speakDirectCalls).toEqual(['k2'])
    // k2 开始播放时窗口只剩 k3，k3 正常预取
    expect(h.prepareCalls).toContain('k3')
    h.finishDirect('k2')
    h.resolvePrepare('k3')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'k3'])
  })

  it('切换 provider 后旧音色预取被取消，后续不播旧预取结果', async () => {
    const h = createHarness({ prefetchCount: 1 })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    await tick()
    expect(h.prepareProviders.get('k2')).toBe('plugin:a:b')

    h.setProviderId('plugin:new:voice')
    const oldK2 = h.prepareHistory.filter(entry => entry.key === 'k2')[0]!
    expect(oldK2.signal.aborted).toBe(true)
    // 切换后队列里的 k2 立即用新 provider 重新预取
    await tick()
    const newK2 = h.prepareHistory.filter(entry => entry.key === 'k2')[1]!
    expect(newK2?.provider).toBe('plugin:new:voice')

    // 旧预取迟到返回成功也不应播放，播的是新 provider 的结果
    h.resolvePrepare('k1')
    oldK2.d.resolve('old-voice-audio')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])
    h.finishPlayPrepared('k1')
    newK2.d.resolve('new-voice-audio')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'new-voice-audio'])
  })

  it('onActiveChange 跟踪当前朗读段，播完与 stop 都会清空', async () => {
    const h = createHarness({ prefetchCount: 0, providerId: 'browser', prefetchable: false })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    await tick()
    expect(h.activeChanges).toEqual(['k1'])
    expect(h.queue.getActiveKey()).toBe('k1')

    h.finishDirect('k1')
    await tick()
    expect(h.activeChanges).toEqual(['k1', 'k2'])

    h.finishDirect('k2')
    await tick()
    expect(h.activeChanges).toEqual(['k1', 'k2', null])
    expect(h.queue.getActiveKey()).toBeNull()
  })

  it('stop 后立即入队的新段仍能重新开始朗读', async () => {
    const h = createHarness({ prefetchCount: 0, providerId: 'browser', prefetchable: false })
    h.queue.enqueue('第一段', 'k1')
    await tick()
    expect(h.speakDirectCalls).toEqual(['k1'])

    h.queue.stop()
    expect(h.queue.getActiveKey()).toBeNull()
    h.queue.enqueue('第二段', 'k2')
    h.finishDirect('k1')
    await tick()
    expect(h.speakDirectCalls).toEqual(['k1', 'k2'])
  })

  it('浏览器语音不支持预合成时不预取', async () => {
    const h = createHarness({ prefetchCount: 2, providerId: 'browser', prefetchable: false })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    await tick()
    expect(h.prepareCalls).toEqual([])
    expect(h.speakDirectCalls).toEqual(['k1'])
  })

  it('暂停保留队列与已读记录，恢复时从断点继续当前段且不重播已完成段', async () => {
    const h = createHarness({ prefetchCount: 1 })
    h.queue.enqueue('第一段', 'k1')
    h.queue.enqueue('第二段', 'k2')
    await tick()
    h.resolvePrepare('k1')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])

    h.setPauseCheckpoint({ seconds: 3.5 })
    h.queue.pause()
    expect(h.pausePlayback).toHaveBeenCalledTimes(1)
    expect(h.stopPlayback).not.toHaveBeenCalled()
    expect(h.queue.getActiveKey()).toBeNull()
    // 暂停期间到达的新段只入队，不播放也不预取
    h.queue.enqueue('第三段', 'k3')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1'])
    expect(h.prepareCalls).not.toContain('k3')

    h.queue.resume()
    await tick()
    // 当前段 k1 带断点重播；已读记录保留，k1 不会再次入队
    expect(h.playPreparedCalls).toEqual(['k1', 'k1'])
    expect(h.playPreparedResumes).toEqual([undefined, { seconds: 3.5 }])
    h.finishPlayPrepared('k1')
    h.resolvePrepare('k2')
    h.resolvePrepare('k3')
    await tick()
    expect(h.playPreparedCalls).toEqual(['k1', 'k1', 'k2'])
  })

  it('浏览器语音暂停后从当前句恢复', async () => {
    const h = createHarness({ prefetchCount: 0, providerId: 'browser', prefetchable: false })
    h.queue.enqueue('第一段', 'k1')
    await tick()
    expect(h.speakDirectCalls).toEqual(['k1'])
    h.setPauseCheckpoint({ sentenceIndex: 2 })
    h.queue.pause()
    h.queue.resume()
    await tick()
    expect(h.speakDirectCalls).toEqual(['k1', 'k1'])
    expect(h.speakDirectResumes).toEqual([undefined, { sentenceIndex: 2 }])
  })

  it('用户停止会清空断点，再次入队从新开始', async () => {
    const h = createHarness({ prefetchCount: 0, providerId: 'browser', prefetchable: false })
    h.queue.enqueue('第一段', 'k1')
    await tick()
    h.setPauseCheckpoint({ seconds: 5 })
    h.queue.pause()
    h.queue.stop()
    expect(h.stopPlayback).toHaveBeenCalledTimes(1)
    expect(h.queue.getActiveKey()).toBeNull()
    h.queue.enqueue('第一段', 'k1')
    await tick()
    expect(h.speakDirectCalls).toEqual(['k1', 'k1'])
    expect(h.speakDirectResumes).toEqual([undefined, undefined])
  })
})
