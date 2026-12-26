/**
 * 自动朗读队列核心（纯逻辑、不碰 DOM / store，可在 node 环境单测）：
 * 播放第 N 段的同时预合成后面 N..N+prefetchCount-1 段，当前段播完直接消费已备好的音频。
 */
import { markdownToSpeechText } from './message-speech'

export interface AutoReadAloudQueueItem {
  key: string
  text: string
}

interface PrefetchSlot<TPrepared> {
  key: string
  providerId: string
  controller: AbortController
  promise: Promise<TPrepared>
}

export interface AutoReadAloudQueueDeps<TPrepared> {
  prepare: (item: AutoReadAloudQueueItem, providerId: string, signal: AbortSignal) => Promise<TPrepared>
  playPrepared: (prepared: TPrepared, signal: AbortSignal) => Promise<void>
  speakDirect: (item: AutoReadAloudQueueItem, providerId: string, signal: AbortSignal) => Promise<void>
  isPrefetchable: (providerId: string) => boolean
  getProviderId: () => string
  getPrefetchCount: () => number
  stopPlayback: () => void
  /** 当前朗读段变化（开始播一段 / 播完 / 被 stop 清空）；供界面显示「停止朗读」入口。 */
  onActiveChange?: (key: string | null) => void
}

export class AutoReadAloudQueue<TPrepared> {
  private queue: AutoReadAloudQueueItem[] = []
  private knownKeys = new Set<string>()
  private prefetches = new Map<string, PrefetchSlot<TPrepared>>()
  /** 同一项同一 provider 预取失败后不再反复自动重试，改由播放时走 speakDirect */
  private failed = new Set<string>()
  private generation = 0
  private running = false
  private runController: AbortController | null = null
  private activeKey: string | null = null

  constructor(private readonly deps: AutoReadAloudQueueDeps<TPrepared>) {}

  enqueue(text: string, key: string): void {
    const speechText = markdownToSpeechText(text)
    if (!speechText || this.knownKeys.has(key)) return
    this.knownKeys.add(key)
    this.queue.push({ key, text: speechText })
    // 播放中收到新段时 drain 不会重进，这里直接对账一次让新段立刻开始预取。
    this.syncPrefetchWindow(this.generation)
    void this.drain()
  }

  stop(): void {
    this.generation++
    this.queue.length = 0
    this.knownKeys.clear()
    this.failed.clear()
    this.abortAllPrefetches()
    this.runController?.abort()
    this.runController = null
    this.setActiveKey(null)
    this.deps.stopPlayback()
  }

  /** 当前正在朗读（或等待预合成）的段 key；null = 空闲。 */
  getActiveKey(): string | null {
    return this.activeKey
  }

  /** 预取段数 / 合成服务偏好变化时调用，立即收缩多余预取或补齐新窗口。 */
  syncSettings(): void {
    this.syncPrefetchWindow(this.generation)
  }

  private isActive(gen: number, signal: AbortSignal): boolean {
    return this.generation === gen && !signal.aborted
  }

  private setActiveKey(key: string | null): void {
    if (this.activeKey === key) return
    this.activeKey = key
    this.deps.onActiveChange?.(key)
  }

  private abortPrefetch(key: string): void {
    const slot = this.prefetches.get(key)
    if (!slot) return
    this.prefetches.delete(key)
    slot.controller.abort()
  }

  private abortAllPrefetches(): void {
    for (const key of [...this.prefetches.keys()]) this.abortPrefetch(key)
  }

  private failId(key: string, providerId: string): string {
    return `${key}\u0000${providerId}`
  }

  private syncPrefetchWindow(gen: number): void {
    if (this.generation !== gen) return
    const providerId = this.deps.getProviderId()
    const rawCount = this.deps.getPrefetchCount()
    const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0
    const canPrefetch = count > 0 && this.deps.isPrefetchable(providerId)
    const windowItems = canPrefetch ? this.queue.slice(0, count) : []
    const windowKeys = new Set(windowItems.map(item => item.key))

    for (const [key, slot] of [...this.prefetches]) {
      if (!windowKeys.has(key) || slot.providerId !== providerId) this.abortPrefetch(key)
    }
    for (const item of windowItems) {
      if (this.prefetches.has(item.key)) continue
      const failId = this.failId(item.key, providerId)
      if (this.failed.has(failId)) continue
      const controller = new AbortController()
      const slot: PrefetchSlot<TPrepared> = {
        key: item.key,
        providerId,
        controller,
        promise: Promise.resolve().then(() => this.deps.prepare(item, providerId, controller.signal))
      }
      this.prefetches.set(item.key, slot)
      void slot.promise.catch(() => {
        // 已被消费或取消的预取不再回写状态；仍在预取表里的失败项移出窗口，让位给后面段。
        if (this.prefetches.get(item.key) !== slot) return
        this.prefetches.delete(item.key)
        if (!controller.signal.aborted) {
          this.failed.add(failId)
          this.syncPrefetchWindow(gen)
        }
      })
    }
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    const gen = this.generation
    const runController = new AbortController()
    this.runController = runController
    const signal = runController.signal
    try {
      while (this.queue.length > 0 && this.isActive(gen, signal)) {
        this.syncPrefetchWindow(gen)
        const item = this.queue.shift()!
        this.setActiveKey(item.key)
        const providerId = this.deps.getProviderId()
        // 先从预取表取出当前段（脱离窗口管理，不被接下来的窗口对账取消），再立刻补满后续预取。
        const slot = this.prefetches.get(item.key)
        if (slot) {
          this.prefetches.delete(item.key)
          if (slot.providerId !== providerId) slot.controller.abort()
          else signal.addEventListener('abort', () => slot.controller.abort(), { once: true })
        }
        this.syncPrefetchWindow(gen)

        try {
          if (slot && !slot.controller.signal.aborted) {
            try {
              const prepared = await slot.promise
              if (!this.isActive(gen, signal)) return
              await this.deps.playPrepared(prepared, signal)
            } catch (error) {
              if (!this.isActive(gen, signal)) return
              if (slot.controller.signal.aborted) continue
              await this.deps.speakDirect(item, providerId, signal)
            }
          } else {
            await this.deps.speakDirect(item, providerId, signal)
          }
        } catch {
          // 自动朗读不弹错误 toast，单段失败不阻塞后面的段。
        }
      }
    } finally {
      if (this.runController === runController) this.runController = null
      // stop() 会把 runController 置空；running 必须由收尾的 drain 复位，
      // 否则停止后再来新段时 drain 会因 running 仍为 true 而直接返回。
      this.running = false
      if (this.generation === gen) this.setActiveKey(null)
      // stop() 之后立即入队的新段可能撞上旧 drain 尚未收尾；这里统一接手。
      if (this.queue.length > 0) void this.drain()
    }
  }
}
