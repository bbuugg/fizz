/** 游戏独占的可暂停时钟：隐藏期间不推进帧、延迟任务或游戏时间。 */
interface Timer {
  callback: (...args: unknown[]) => void
  args: unknown[]
  interval: number | null
  remaining: number
  started: number
  handle?: number
}
interface Frame { callback: FrameRequestCallback; handle?: number }
type ClockHost = Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame' | 'setTimeout' | 'clearTimeout'> & { performance: Pick<Performance, 'now'> }

export class GameClock {
  private timers = new Map<number, Timer>()
  private frames = new Map<number, Frame>()
  private nextId = 1
  private active = true
  private pausedAt: number | null = null
  private pausedDuration = 0

  constructor(private host: ClockHost) {}

  now = (): number => (this.pausedAt ?? this.host.performance.now()) - this.pausedDuration

  requestAnimationFrame = (callback: FrameRequestCallback): number => {
    if (!this.active) return 0
    const id = this.nextId++
    const frame = { callback }
    this.frames.set(id, frame)
    this.scheduleFrame(id, frame)
    return id
  }

  cancelAnimationFrame = (id: number): void => {
    const frame = this.frames.get(id)
    if (frame?.handle !== undefined) this.host.cancelAnimationFrame(frame.handle)
    this.frames.delete(id)
  }

  setTimeout = (callback: (...args: unknown[]) => void, delay = 0, ...args: unknown[]): number => this.addTimer(callback, delay, null, args)
  setInterval = (callback: (...args: unknown[]) => void, delay = 0, ...args: unknown[]): number => this.addTimer(callback, delay, Math.max(1, delay), args)
  clearTimeout = (id: number): void => {
    const timer = this.timers.get(id)
    if (timer?.handle !== undefined) this.host.clearTimeout(timer.handle)
    this.timers.delete(id)
  }
  clearInterval = this.clearTimeout

  setPaused(paused: boolean): void {
    if (!this.active || paused === (this.pausedAt !== null)) return
    const now = this.host.performance.now()
    if (paused) {
      this.pausedAt = now
      for (const frame of this.frames.values()) {
        if (frame.handle !== undefined) this.host.cancelAnimationFrame(frame.handle)
        frame.handle = undefined
      }
      for (const timer of this.timers.values()) {
        if (timer.handle !== undefined) {
          this.host.clearTimeout(timer.handle)
          timer.remaining = Math.max(0, timer.remaining - (now - timer.started))
        }
        timer.handle = undefined
      }
    } else {
      this.pausedDuration += now - this.pausedAt!
      this.pausedAt = null
      for (const [id, frame] of this.frames) this.scheduleFrame(id, frame)
      for (const [id, timer] of this.timers) this.scheduleTimer(id, timer)
    }
  }

  dispose(): void {
    this.setPaused(true)
    this.active = false
    this.frames.clear()
    this.timers.clear()
  }

  private scheduleFrame(id: number, frame: Frame): void {
    if (!this.active || this.pausedAt !== null) return
    frame.handle = this.host.requestAnimationFrame(() => {
      frame.handle = undefined
      if (!this.active || this.pausedAt !== null || !this.frames.delete(id)) return
      frame.callback(this.now())
    })
  }

  private addTimer(callback: Timer['callback'], delay: number, interval: number | null, args: unknown[]): number {
    if (!this.active) return 0
    const id = this.nextId++
    const timer: Timer = { callback, args, interval, remaining: Math.max(0, delay), started: 0 }
    this.timers.set(id, timer)
    this.scheduleTimer(id, timer)
    return id
  }

  private scheduleTimer(id: number, timer: Timer): void {
    if (!this.active || this.pausedAt !== null) return
    timer.started = this.host.performance.now()
    timer.handle = this.host.setTimeout(() => {
      timer.handle = undefined
      if (!this.active || this.pausedAt !== null || !this.timers.has(id)) return
      if (timer.interval === null) this.timers.delete(id)
      else timer.remaining = timer.interval
      try { timer.callback(...timer.args) } finally {
        // 不追赶隐藏期间的 interval；回调内部取消 / 暂停时也不能重新排队。
        if (timer.interval !== null && this.timers.has(id)) this.scheduleTimer(id, timer)
      }
    }, timer.remaining)
  }
}
