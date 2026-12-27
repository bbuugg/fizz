/**
 * 自动朗读队列核心（纯逻辑、不碰 DOM / store，可在 node 环境单测）：
 * 播放第 N 段的同时预合成后面 N..N+prefetchCount-1 段，当前段播完直接消费已备好的音频。
 */
import type { TtsPlaybackCheckpoint } from '@fizz/agent-client/tts'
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
  playPrepared: (
    prepared: TPrepared,
    signal: AbortSignal,
    resume?: TtsPlaybackCheckpoint
  ) => Promise<void>
  speakDirect: (
    item: AutoReadAloudQueueItem,
    providerId: string,
    signal: AbortSignal,
    resume?: TtsPlaybackCheckpoint
  ) => Promise<void>
  isPrefetchable: (providerId: string) => boolean
  getProviderId: () => string
  getPrefetchCount: () => number
  /** 暂停当前播放并返回断点；与 stopPlayback 不同，队列本身保留。 */
  pausePlayback: () => TtsPlaybackCheckpoint | null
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
  private paused = false
  private runController: AbortController | null = null
  private activeKey: string | null = null
  /** 已从队列取出、正在准备或播放的段；暂停时放回队首，正常播完清空。 */
  private currentItem: AutoReadAloudQueueItem | null = null
  /** 当前段已预合成好的音频；暂停时随断点一起保留，恢复时不重新合成。 */
  private currentPrepared: TPrepared | null = null
  /** 暂停时的断点与已备好的音频，只对队首那一段生效一次。 */
  private resumeState: {
    key: string
    checkpoint?: TtsPlaybackCheckpoint
    prepared?: TPrepared
  } | null = null

  constructor(private readonly deps: AutoReadAloudQueueDeps<TPrepared>) {}

  enqueue(text: string, key: string): void {
    const speechText = markdownToSpeechText(text)
    if (!speechText || this.knownKeys.has(key)) return
    this.knownKeys.add(key)
    this.queue.push({ key, text: speechText })
    if (this.paused) return
    // 播放中收到新段时 drain 不会重进，这里直接对账一次让新段立刻开始预取。
    this.syncPrefetchWindow(this.generation)
    void this.drain()
  }

  stop(): void {
    this.generation++
    this.paused = false
    this.currentItem = null
    this.currentPrepared = null
    this.resumeState = null
    this.queue.length = 0
    this.knownKeys.clear()
    this.failed.clear()
    this.abortAllPrefetches()
    this.runController?.abort()
    this.runController = null
    this.setActiveKey(null)
    this.deps.stopPlayback()
  }

  /** 暂停播放并保留队列、已读记录与当前段断点；切会话时调用，不销毁队列。 */
  pause(): void {
    if (this.paused) return
    if (!this.running && this.queue.length === 0 && !this.currentItem) return
    this.paused = true
    const checkpoint = this.deps.pausePlayback()
    if (this.currentItem) {
      const current = this.currentItem
      const prepared = this.currentPrepared
      this.currentItem = null
      this.currentPrepared = null
      this.queue.unshift(current)
      if (checkpoint || prepared !== null) {
        this.resumeState = {
          key: current.key,
          ...(checkpoint ? { checkpoint } : {}),
          ...(prepared !== null ? { prepared } : {})
        }
      }
    }
    this.generation++
    this.abortAllPrefetches()
    this.runController?.abort()
    this.runController = null
    this.setActiveKey(null)
  }

  /** 从暂停处继续播放：队首段带断点恢复，后续段照旧预取播放。 */
  resume(): void {
    if (!this.paused) return
    this.paused = false
    if (this.queue.length > 0) {
      this.syncPrefetchWindow(this.generation)
      void this.drain()
    }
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
    if (this.generation !== gen || this.paused) return
    const providerId = this.deps.getProviderId()
    const rawCount = this.deps.getPrefetchCount()
    const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0
    const canPrefetch = count > 0 && this.deps.isPrefetchable(providerId)
    // 队首段恢复时已有缓存音频，跳过它把预取窗口让给后面的段。
    const cachedFront = this.resumeState?.prepared !== undefined
      && this.queue[0]?.key === this.resumeState.key
    const windowItems = canPrefetch
      ? (cachedFront ? this.queue.slice(1, 1 + count) : this.queue.slice(0, count))
      : []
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
      while (!this.paused && this.queue.length > 0 && this.isActive(gen, signal)) {
        this.syncPrefetchWindow(gen)
        const item = this.queue.shift()!
        this.currentItem = item
        this.setActiveKey(item.key)
        const providerId = this.deps.getProviderId()
        const resumeEntry = this.resumeState?.key === item.key ? this.resumeState : null
        if (resumeEntry) this.resumeState = null
        const resume = resumeEntry?.checkpoint
        const cachedPrepared = resumeEntry?.prepared
        // 先从预取表取出当前段（脱离窗口管理，不被接下来的窗口对账取消），再立刻补满后续预取。
        const slot = this.prefetches.get(item.key)
        if (slot) {
          this.prefetches.delete(item.key)
          if (slot.providerId !== providerId) slot.controller.abort()
          else signal.addEventListener('abort', () => slot.controller.abort(), { once: true })
        }
        this.syncPrefetchWindow(gen)

        try {
          if (cachedPrepared !== undefined) {
            this.currentPrepared = cachedPrepared
            await this.deps.playPrepared(cachedPrepared, signal, resume)
          } else {
            const failId = this.failId(item.key, providerId)
            let prepared: TPrepared | undefined
            if (slot && !slot.controller.signal.aborted) {
              try {
                prepared = await slot.promise
              } catch {
                if (!this.isActive(gen, signal)) return
                if (slot.controller.signal.aborted) {
                  this.currentItem = null
                  this.currentPrepared = null
                  continue
                }
              }
            } else if (this.deps.isPrefetchable(providerId) && !this.failed.has(failId)) {
              // 预取窗口为 0 / 预取被取消时，当前段仍走可保存 prepared 的准备路径，
              // 暂停恢复时复用已合成分段，不必重新合成。
              try {
                prepared = await this.deps.prepare(item, providerId, signal)
              } catch {
                if (!this.isActive(gen, signal)) return
                this.failed.add(failId)
              }
            }
            if (prepared !== undefined) {
              if (!this.isActive(gen, signal)) return
              this.currentPrepared = prepared
              await this.deps.playPrepared(prepared, signal, resume)
            } else {
              await this.deps.speakDirect(item, providerId, signal, resume)
            }
          }
        } catch {
          // 自动朗读不弹错误 toast，单段失败不阻塞后面的段。
        }
        if (!this.isActive(gen, signal)) return
        this.currentItem = null
        this.currentPrepared = null
      }
    } finally {
      if (this.runController === runController) this.runController = null
      // stop() 会把 runController 置空；running 必须由收尾的 drain 复位，
      // 否则停止后再来新段时 drain 会因 running 仍为 true 而直接返回。
      this.running = false
      if (this.generation === gen) this.setActiveKey(null)
      // stop() 之后立即入队的新段可能撞上旧 drain 尚未收尾；暂停时不能继续 drain。
      if (this.queue.length > 0 && !this.paused) void this.drain()
    }
  }
}
