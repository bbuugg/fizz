/**
 * 从只读追踪事件里累计「一轮」的分段耗时（纯内存增量累计，不落正文）。
 *
 * 口径全部基于宿主引擎真实打点：
 * - 模型等待：`step-first-output.latencyMs`（首个输出前的时间；没观测到首字就不算这段）；
 * - 工具执行：该步内 `[tool-execute-start, tool-execute-end]` 区间的**并集**墙钟（并行工具不重复相加）；
 * - 步骤总时长：`step-end.durationMs`；
 * - 模型生成：`max(0, 步骤总时长 - 模型等待 - 工具执行)`；
 * - 其他开销：整轮墙钟（`turn-end` 或落盘 usage 的 durationMs）减去上述步骤总时长后的余量。
 */
import type { AgentTraceEvent } from '@fizz/plugin/agent-trace'

export interface TraceTimingTotals {
  /** 模型首字等待累计（ms） */
  waitMs: number
  /** 工具执行区间并集累计（ms） */
  toolMs: number
  /** 已观测步骤总时长累计（ms） */
  stepMs: number
  /** 已观测步骤数（模型调用次数） */
  modelCalls: number
}

export interface CompletedStepTiming {
  requestId: string
  waitMs: number
  toolMs: number
  stepMs: number
}

interface StepState {
  startAt: number
  waitMs?: number
  intervals: Array<[number, number]>
  openTools: Map<string, number>
}

function mergeUnion(intervals: Array<[number, number]>): number {
  if (!intervals.length) return 0
  const sorted = [...intervals].sort((a, b) => a[0] - b[0])
  let total = 0
  let [curStart, curEnd] = sorted[0]!
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i]!
    if (s <= curEnd) curEnd = Math.max(curEnd, e)
    else {
      total += Math.max(0, curEnd - curStart)
      curStart = s
      curEnd = e
    }
  }
  return total + Math.max(0, curEnd - curStart)
}

/** 把一个批次里的已完成步骤拆出分段耗时（step-end 每步只发一次，不会重复计） */
export class TraceTimingTracker {
  private steps = new Map<string, Map<string, StepState>>()
  /** 已完成步骤去重表（有界 FIFO）：重连或重复投递批次时同一 step-end 不重复累加 */
  private completedKeys = new Set<string>()
  constructor(private readonly maxRequests = 1000) {}

  private markCompleted(key: string): void {
    this.completedKeys.add(key)
    while (this.completedKeys.size > 50_000) {
      const oldest = this.completedKeys.values().next().value
      if (oldest === undefined) break
      this.completedKeys.delete(oldest)
    }
  }

  private touch(requestId: string): Map<string, StepState> {
    let map = this.steps.get(requestId)
    if (map) {
      this.steps.delete(requestId)
      this.steps.set(requestId, map)
      return map
    }
    map = new Map()
    this.steps.set(requestId, map)
    while (this.steps.size > this.maxRequests) {
      const oldest = this.steps.keys().next().value
      if (oldest === undefined) break
      this.steps.delete(oldest)
    }
    return map
  }

  ingest(events: AgentTraceEvent[]): CompletedStepTiming[] {
    const completed: CompletedStepTiming[] = []
    for (const event of events) {
      if (event.parentToolCallId) continue // 子智能体内部步骤与主轮分开，避免重复算主轮工具执行
      const kind = event.kind
      const d = event.data
      if (kind === 'step-start' || kind === 'step-first-output' || kind === 'tool-execute-start' || kind === 'tool-execute-end' || kind === 'step-end') {
        const engineId = typeof d.engineId === 'string' ? d.engineId : ''
        const step = typeof d.step === 'number' ? d.step : -1
        if (step < 0) continue
        const key = `${engineId}:${step}`
        const doneKey = `${event.requestId}:${key}`
        if (kind === 'step-start') {
          if (this.completedKeys.has(doneKey)) continue
          const map = this.touch(event.requestId)
          map.set(key, { startAt: event.at, intervals: [], openTools: new Map() })
          continue
        }
        if (this.completedKeys.has(doneKey)) continue
        const map = this.touch(event.requestId)
        const state = map.get(key)
        if (!state) continue
        if (kind === 'step-first-output') {
          if (typeof d.latencyMs === 'number' && Number.isFinite(d.latencyMs)) {
            state.waitMs = Math.max(0, d.latencyMs)
          }
        } else if (kind === 'tool-execute-start') {
          const toolCallId = typeof d.toolCallId === 'string' ? d.toolCallId : ''
          if (toolCallId) state.openTools.set(toolCallId, event.at)
        } else if (kind === 'tool-execute-end') {
          const toolCallId = typeof d.toolCallId === 'string' ? d.toolCallId : ''
          const startAt = toolCallId ? state.openTools.get(toolCallId) : undefined
          if (startAt !== undefined) {
            state.intervals.push([startAt, Math.max(startAt, event.at)])
            state.openTools.delete(toolCallId)
          }
        } else if (kind === 'step-end') {
          // 未收到 execute-end 的工具不计入工具时长（没有观测到终点就不编造），但仍按 open 起点截到 step-end 计算区间更贴近真实墙钟。
          for (const startAt of state.openTools.values()) state.intervals.push([startAt, Math.max(startAt, event.at)])
          const stepMs = typeof d.durationMs === 'number' && Number.isFinite(d.durationMs)
            ? Math.max(0, d.durationMs)
            : Math.max(0, event.at - state.startAt)
          completed.push({
            requestId: event.requestId,
            waitMs: state.waitMs ?? 0,
            toolMs: mergeUnion(state.intervals),
            stepMs
          })
          map.delete(key)
          this.markCompleted(doneKey)
        }
      }
    }
    return completed
  }
}

export function addTimingTotals(prev: TraceTimingTotals | undefined, delta: CompletedStepTiming): TraceTimingTotals {
  return {
    waitMs: (prev?.waitMs ?? 0) + delta.waitMs,
    toolMs: (prev?.toolMs ?? 0) + delta.toolMs,
    stepMs: (prev?.stepMs ?? 0) + delta.stepMs,
    modelCalls: (prev?.modelCalls ?? 0) + 1
  }
}

/** 把一组会话追踪摘要的分段汇总成耗时构成（四段不重叠，其余归入其他开销） */
export function summarizeTimingBreakdown(rows: Array<{ timing?: TraceTimingTotals; durationMs?: number }>): {
  waitMs: number
  generateMs: number
  toolMs: number
  otherMs: number
  totalMs: number
  tracedTurns: number
  modelCalls: number
} {
  let waitMs = 0
  let generateMs = 0
  let toolMs = 0
  let otherMs = 0
  let tracedTurns = 0
  let modelCalls = 0
  for (const row of rows) {
    const t = row.timing
    if (!t || t.modelCalls <= 0) continue
    tracedTurns += 1
    modelCalls += t.modelCalls
    const wait = Math.max(0, t.waitMs)
    const tool = Math.max(0, t.toolMs)
    const step = Math.max(wait + tool, t.stepMs)
    const generate = Math.max(0, step - wait - tool)
    waitMs += wait
    toolMs += tool
    generateMs += generate
    if (typeof row.durationMs === 'number' && Number.isFinite(row.durationMs)) {
      otherMs += Math.max(0, row.durationMs - step)
    }
  }
  const totalMs = waitMs + generateMs + toolMs + otherMs
  return { waitMs, generateMs, toolMs, otherMs, totalMs, tracedTurns, modelCalls }
}
