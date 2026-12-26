/** 一次只允许一段收音；已关麦的会话可以并行收尾，但按开麦顺序交付。 */
import type { VoiceSession, VoiceSessionCallbacks } from './types'

type Outcome = 'success' | 'empty' | 'silent' | 'error'
export interface CaptureState {
  phase: 'idle' | 'starting' | 'listening' | 'processing' | Outcome
  pendingCount: number
  processingSince: number | null
  interim: string
}
export const idleCapture: CaptureState = { phase: 'idle', pendingCount: 0, processingSince: null, interim: '' }

interface Entry {
  phase: 'starting' | 'listening' | 'processing' | 'ended'
  since: number | null
  session: VoiceSession | null
  interim: string
  buffered: string[]
  speech: boolean
  received: boolean
  failed: boolean
}

export function createCaptureQueue(
  publish: (state: CaptureState) => void,
  output: Pick<VoiceSessionCallbacks, 'onTranscript' | 'onUnavailable' | 'onError'>
) {
  const queue: Entry[] = []
  const recording = () => queue.find(e => e.phase === 'starting' || e.phase === 'listening')
  function update(): void {
    const active = recording()
    publish({
      phase: active?.phase === 'starting' ? 'starting' : active ? 'listening' : 'processing',
      pendingCount: queue.length - Number(!!active),
      processingSince: queue[0]?.since ?? null,
      interim: queue.map(e => e.buffered.join('') + e.interim).filter(Boolean).join(' ')
    })
  }
  function process(entry: Entry): void {
    if (entry !== recording()) return
    entry.phase = 'processing'
    entry.since = Date.now()
    update()
  }
  function flush(): void {
    while (queue.length) {
      const head = queue[0]!
      for (const text of head.buffered.splice(0)) output.onTranscript(text)
      if (head.phase !== 'ended') break
      queue.shift()
      if (!queue.length) {
        const phase = head.failed ? 'error' : head.received ? 'success' : head.speech ? 'empty' : 'silent'
        publish({ ...idleCapture, phase })
        return
      }
    }
    if (queue.length) update()
  }
  function start(open: (callbacks: VoiceSessionCallbacks) => VoiceSession | null): boolean {
    if (recording()) return false
    const entry: Entry = { phase: 'starting', since: null, session: null, interim: '', buffered: [], speech: false, received: false, failed: false }
    queue.push(entry)
    update()
    // 先登记再调用适配器：start 内部可能同步失败或结束。
    const live = () => entry.phase !== 'ended'
    const callbacks: VoiceSessionCallbacks = {
      onListening() {
        if (entry.phase !== 'starting') return
        entry.phase = 'listening'
        update()
      },
      onProcessing: () => process(entry),
      onSpeech() { entry.speech = true },
      onInterim(text) {
        if (!live()) return
        if (text.trim()) entry.speech = true
        entry.interim = text
        update()
      },
      onTranscript(text) {
        if (!live() || !text.trim()) return
        entry.received = true
        entry.interim = ''
        entry.buffered.push(text)
        flush()
      },
      onError(message) {
        if (!live()) return
        entry.failed = true
        output.onError(message)
      },
      onUnavailable() {
        if (!live()) return
        entry.failed = true
        output.onUnavailable?.()
      },
      onEnd() {
        if (!live()) return
        entry.phase = 'ended'
        entry.interim = ''
        entry.session = null
        flush()
      }
    }
    try {
      const session = open(callbacks)
      if (!live()) return false
      if (session) {
        entry.session = session
        return true
      }
    } catch (error) {
      callbacks.onError(error instanceof Error ? error.message : String(error))
    }
    entry.failed = true
    callbacks.onEnd()
    return false
  }
  function stop(): void {
    const active = recording()
    if (!active) return
    process(active)
    try {
      active.session?.stop()
    } catch (error) {
      active.failed = true
      active.phase = 'ended'
      try { active.session?.cancel() } catch { /* 已失效 */ }
      output.onError(error instanceof Error ? error.message : String(error))
      flush()
    }
  }
  function cancel(): void {
    for (const entry of queue.splice(0)) {
      entry.phase = 'ended'
      try { entry.session?.cancel() } catch { /* 不影响其他会话清理 */ }
    }
    publish(idleCapture)
  }
  return { start, stop, cancel, busy: () => queue.length > 0 }
}
