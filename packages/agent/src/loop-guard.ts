import { createHash } from 'node:crypto'
import type { Message } from '@earendil-works/pi-ai'
import { mergeRawUsage, normalizeUsage, type RawUsage } from './usage'
import { DEFAULT_LOOP_GUARD, type LoopGuardSettings, type LoopStopInfo } from '@fizz/contracts'
import { agentLog } from './log'
import { LOOP_GUARD_MARKER, withoutLoopHint } from './step-context'

type Part = {
  type: string
  toolCallId?: string
  toolName?: string
  input?: unknown
  output?: unknown
  error?: unknown
  preliminary?: boolean
}
type Sample = { name: string; key: string; failure?: string; step: number }

/** 每次 SDK 请求链独立累计用量和中止信号；断点续跑只复用检测历史。 */
export function guardStream(guard: LoopGuard, maxSteps: number, signal?: AbortSignal, pending?: () => boolean) {
  const controller = new AbortController()
  const budget = ({ steps }: { steps: unknown[] }) => steps.length >= Math.max(1, maxSteps)
  let completed: RawUsage | null = null
  return {
    abortSignal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    stopWhen(context: Parameters<typeof budget>[0]) {
      if (guard.stop && pending?.()) guard.reset()
      return !!guard.stop || budget(context)
    },
    finishStep(usage: unknown) {
      completed = mergeRawUsage(completed, normalizeUsage(usage))
    },
    get usage() { return completed ?? undefined },
    text(delta: string) {
      const prefix = guard.text(delta)
      if (guard.stop?.stopReason === 'text-loop') controller.abort()
      return prefix
    },
    get interrupted() { return controller.signal.aborted }
  }
}

/** 忽略对象键序，保留数组顺序。非 JSON 输出不能可靠比较，宁可中断计数。 */
function fingerprint(value: unknown): string | undefined {
  try {
    const json = JSON.stringify(value, (_, v) => {
      if (v instanceof Error) return [v.name, v.message]
      if (!v || typeof v !== 'object' || Array.isArray(v)) return v
      return Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
    })
    return createHash('sha256').update(json).digest('hex')
  } catch { return undefined }
}

/** 每个 run 独立持有；断点续跑沿用，用户插话清空。只保留有限数量的指纹。 */
export class LoopGuard {
  private history: Sample[] = []
  private step = 0
  private fence = ''
  private line = ''
  private hint = ''
  private tail = ''
  private unchecked = 0
  stop?: { stopReason: 'tool-loop' | 'text-loop'; loop: LoopStopInfo }

  constructor(private readonly config: LoopGuardSettings = DEFAULT_LOOP_GUARD) {}

  reset(): void {
    this.history = []
    this.hint = ''
    this.stop = undefined
    this.startStep()
  }

  startStep(): void {
    this.tail = ''
    this.unchecked = 0
    this.fence = ''
    this.line = ''
  }

  /** 按模型发出的调用顺序配对，不把并行完成顺序、调用 ID 或中间进度算进指纹。 */
  recordStep(content: readonly Part[] = []): void {
    if (!this.config.enabled || this.stop) return
    this.hint = ''
    const step = ++this.step
    const batch: Sample[] = []
    const results = new Map<string, Part>()
    for (const part of content) {
      if (part.toolCallId && !part.preliminary && (part.type === 'tool-result' || part.type === 'tool-error')) {
        results.set(part.toolCallId, part)
      }
    }
    for (const call of content) {
      if (call.type !== 'tool-call') continue
      const result = call.toolCallId && results.get(call.toolCallId)
      if (!result || !call.toolName) return this.reset()
      const output = result.type === 'tool-error' ? result.error : result.output
      const failed = result.type === 'tool-error' ||
        (typeof output === 'string' && /\[exit code: [1-9]\d*\]/.test(output)) ||
        (output && typeof output === 'object' && 'isError' in output && output.isError === true)
      const key = fingerprint([call.toolName, call.input, result.type, output])
      if (!key) return this.reset()
      batch.push({ step, name: call.toolName, key, failure: failed ? fingerprint([call.toolName, output]) : undefined })
    }
    const sample = batch.at(-1)
    if (!sample) return
    // 同一决策里并行发出的 AAA 或 ABAB 只计一次。整批收齐后才判断，避免中途误停。
    for (let size = 1; size <= 4 && size < batch.length; size++) {
      if (batch.length % size === 0 && batch.every((v, i) => v.key === batch[i % size].key)) {
        batch.length = size
        break
      }
    }
    const h = this.history
    const limit = Math.max(16, this.config.stop)
    h.push(...batch.slice(-limit))
    if (h.length > limit) h.splice(0, h.length - limit)
    const n = h.length
    const streak = (field: 'key' | 'failure') => {
      let count = 0
      for (let i = n - 1; i >= 0 && h[i][field] === sample[field]; i--) {
        if (h[i].step !== h[i + 1]?.step) count++
      }
      return count
    }
    const same = streak('key')
    if (same === 3) agentLog('info', `[loop] ${sample.name} 连续 3 次返回相同结果`)
    if (same >= this.config.stop) {
      this.stop = { stopReason: 'tool-loop', loop: { count: same, tools: [sample.name] } }
      return
    }
    if (this.config.cycles) {
      for (let size = 2; size <= 4 && size * 4 <= n; size++) {
        const cycle = h.slice(-size)
        if (cycle.every(v => v.key === sample.key)) continue
        const rounds = h.slice(-size * 4)
        // 四轮分别从不同模型决策开始，不能把同一批的并发调用拆成四轮。
        if (rounds.every((v, i) => v.key === cycle[i % size].key &&
          (i < size || i % size !== 0 || v.step !== rounds[i - size].step))) {
          this.stop = { stopReason: 'tool-loop', loop: { count: 4, tools: cycle.map(v => v.name) } }
          return
        }
      }
    }
    // 参数不同、错误相同只能作为纠偏信号，不能据此截断。
    if (same === this.config.warn) {
      this.hint = `The same tool call returned identical results ${same} times in a row.`
    } else if (sample.failure && streak('failure') === this.config.warn) {
      this.hint = `The same tool error occurred ${this.config.warn} times in a row.`
    }
  }

  /** 合成提示只供下一次上游请求使用。 */
  prepare(messages: Message[]): Message[] {
    this.startStep()
    messages = withoutLoopHint(messages)
    if (!this.hint) return messages
    const content = `${LOOP_GUARD_MARKER} ${this.hint} Do not repeat the operation. Change strategy or explain the blocker to the user.`
    this.hint = ''
    return [...messages, { role: 'user', content, timestamp: 0 }]
  }

  /** 返回当前 chunk 可发送的前缀；已发出的内容不回滚。代码块和结构化数据允许更长的重复。 */
  text(delta: string): string {
    if (!this.config.enabled || !this.config.text) return delta
    for (let i = 0; i < delta.length;) {
      const length = Math.min(32 - this.unchecked, delta.length - i)
      const chunk = delta.slice(i, i + length)
      this.tail = (this.tail + chunk).slice(-4096)
      const lines = (this.line + chunk).split('\n')
      this.line = lines.pop()!.slice(0, 80)
      for (const line of lines) {
        const marker = line.trimStart().slice(0, 3)
        if (marker === '```' || marker === '~~~') {
          if (!this.fence) this.fence = marker
          else if (this.fence === marker) this.fence = ''
        }
      }
      i += length
      this.unchecked += length
      if (this.unchecked < 32) break
      this.unchecked = 0
      const s = this.tail
      for (let size = 1; size <= Math.min(512, s.length / 8); size++) {
        if (s.length < 192 || s.at(-1) !== s.at(-1 - size)) continue
        const block = s.slice(-size)
        if (!s.endsWith(block, s.length - size) || !/[\p{L}\p{N}]/u.test(block)) continue
        const structured = this.fence || /[\n\d,;<>\[\]{}|=]/.test(block)
        const count = Math.max(8, Math.ceil((structured ? 2048 : 192) / size))
        if (count * size > s.length) continue
        if (s.endsWith(block.repeat(count))) {
          this.stop = { stopReason: 'text-loop', loop: { count, tools: [] } }
          let end = Math.max(0, i - (count - 1) * size)
          if (end && /[\uD800-\uDBFF]/.test(delta[end - 1])) end--
          return delta.slice(0, end)
        }
      }
    }
    return delta
  }
}
