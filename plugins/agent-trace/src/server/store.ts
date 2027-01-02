/** 追踪落盘：串行批次写入、单轮/总量硬限、保留期；不使用用户工作区目录。 */
import { appendFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { AgentTraceBatch, AgentTraceEvent } from '@fizz/plugin/agent-trace'
import { addTimingTotals, TraceTimingTracker, type TraceTimingTotals } from './timing'

export interface TraceSummary {
  id: string
  conversationId: string
  workspaceId?: string
  backend?: string
  startedAt: number
  /** 未观测到 turn-start 时不能用首条事件伪造整轮耗时。 */
  startObserved?: boolean
  updatedAt: number
  status: string
  events: number
  bytes: number
  tools: number
  failures: number
  steps: number
  dropped: number
  usage?: unknown
  durationMs?: number
  /** 从只读追踪事件累计的分段耗时（未观测到的步骤不计） */
  timing?: TraceTimingTotals
}
export interface TraceStoreOptions { retentionDays: number; maxBytes: number }
const MAX_TURN_BYTES = 2 * 1024 * 1024
const MAX_TURNS = 1000
const fileOf = (id: string): string => `${createHash('sha256').update(id).digest('hex')}.jsonl`
export class TraceStore {
  private rows = new Map<string, TraceSummary>()
  private lane: Promise<unknown> = Promise.resolve()
  private readonly timingTracker = new TraceTimingTracker()
  private ready?: Promise<void>
  dropped = 0
  lastError = ''
  constructor(private dir: string, private options: TraceStoreOptions) {}
  private init(): Promise<void> {
    return this.ready ??= (async () => {
      await mkdir(this.dir, { recursive: true })
      try {
        const saved = JSON.parse(await readFile(join(this.dir, 'index.json'), 'utf8'))
        for (const row of (Array.isArray(saved.rows) ? saved.rows : []).slice(-MAX_TURNS)) {
          if (typeof row.id !== 'string' || typeof row.bytes !== 'number') continue
          this.rows.set(row.id, { ...row, status: row.status === 'running' ? 'interrupted' : row.status })
        }
        this.dropped = Number(saved.dropped) || 0
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.lastError = '追踪索引损坏，已重建空索引' }
      // 清除异常退出留下的孤儿/临时文件；目录只归本插件所有。
      const known = new Set([...this.rows.keys()].map(fileOf))
      for (const file of await readdir(this.dir)) {
        if ((file.endsWith('.jsonl') && !known.has(file)) || file.endsWith('.tmp')) await unlink(join(this.dir, file)).catch(() => {})
      }
      for (const row of this.rows.values()) {
        try { row.bytes = (await stat(join(this.dir, fileOf(row.id)))).size }
        catch { this.rows.delete(row.id) }
      }
      await this.prune()
      await this.saveIndex()
    })().catch(error => { this.ready = undefined; throw error })
  }
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.lane.then(async () => { await this.init(); return fn() })
    this.lane = task.catch(error => { this.lastError = error instanceof Error ? error.message : String(error) })
    return task
  }
  private async saveIndex(): Promise<void> {
    const path = join(this.dir, 'index.json')
    await writeFile(`${path}.tmp`, JSON.stringify({ rows: [...this.rows.values()], dropped: this.dropped }), { mode: 0o600 })
    await rename(`${path}.tmp`, path)
  }
  private async prune(): Promise<void> {
    let bytes = [...this.rows.values()].reduce((sum, row) => sum + row.bytes, 0)
    const cutoff = Date.now() - this.options.retentionDays * 86400000
    for (const row of [...this.rows.values()].sort((a, b) => a.updatedAt - b.updatedAt)) {
      if (row.updatedAt >= cutoff && bytes <= this.options.maxBytes && this.rows.size <= MAX_TURNS) continue
      await unlink(join(this.dir, fileOf(row.id))).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error })
      this.rows.delete(row.id)
      bytes -= row.bytes
    }
  }
  ingest(batch: AgentTraceBatch): Promise<void> {
    return this.serialize(async () => {
      this.dropped += batch.dropped
      const deltasByRequest = new Map<string, ReturnType<TraceTimingTracker['ingest']>>()
      for (const step of this.timingTracker.ingest(batch.events)) {
        const list = deltasByRequest.get(step.requestId) ?? []
        list.push(step)
        deltasByRequest.set(step.requestId, list)
      }
      const grouped = new Map<string, AgentTraceEvent[]>()
      for (const event of batch.events.slice(0, 32)) {
        const id = event.requestId
        if (!id || typeof id !== 'string' || typeof event.at !== 'number') continue
        const events = grouped.get(id) ?? []
        events.push(event); grouped.set(id, events)
      }
      for (const [id, events] of grouped) {
        const first = events[0]!
        const row = { ...(this.rows.get(id) ?? {
          id, conversationId: first.conversationId, workspaceId: first.workspaceId, backend: first.backend,
          startedAt: first.at, startObserved: false, updatedAt: first.at, status: 'running', events: 0,
          bytes: 0, tools: 0, failures: 0, steps: 0, dropped: 0
        }) }
        const lines: string[] = []
        for (const event of events) {
          let line = JSON.stringify(event) + '\n'
          if (Buffer.byteLength(line) > 25000) line = JSON.stringify({ ...event, data: { truncated: true } }) + '\n'
          const size = Buffer.byteLength(line)
          row.updatedAt = Math.max(row.updatedAt, event.at)
          const data = event.data
          if (event.kind === 'turn-start') {
            row.startedAt = typeof data.startedAt === 'number' ? data.startedAt : event.at
            row.startObserved = true
            row.status = 'running'
          }
          if (event.kind === 'tool-call' || event.kind === 'subagent:tool-call') row.tools++
          if ((event.kind === 'tool-result' || event.kind === 'subagent:tool-result') && data.isError === true) row.failures++
          if (event.kind === 'step-start' && !event.parentToolCallId) row.steps++
          if (event.kind === 'finish' && !event.parentToolCallId) {
            row.usage = data.usage
            const usage = data.usage as { durationMs?: number } | undefined
            row.durationMs = usage?.durationMs ?? (typeof data.durationMs === 'number' ? data.durationMs : undefined)
          }
          if (event.kind === 'turn-end' || event.kind === 'conversation:finished') {
            row.status = String(data.finishReason ?? 'done')
            if (row.startObserved) row.durationMs ??= Math.max(0, event.at - row.startedAt)
          }
          if (row.bytes + size > MAX_TURN_BYTES || row.events >= 2000) { row.dropped++; this.dropped++; continue }
          row.bytes += size; row.events++; lines.push(line)
        }
        for (const step of deltasByRequest.get(id) ?? []) row.timing = addTimingTotals(row.timing, step)
        if (lines.length) await appendFile(join(this.dir, fileOf(id)), lines.join(''), { mode: 0o600 })
        this.rows.set(id, row)
      }
      await this.prune()
      await this.saveIndex()
    })
  }
  list(): Promise<{ rows: TraceSummary[]; dropped: number; lastError: string }> {
    return this.serialize(async () => {
      await this.prune()
      return { rows: [...this.rows.values()].sort((a, b) => b.updatedAt - a.updatedAt), dropped: this.dropped, lastError: this.lastError }
    })
  }
  detail(id: string): Promise<{ summary: TraceSummary; events: AgentTraceEvent[] }> {
    return this.serialize(async () => {
      const summary = this.rows.get(id)
      if (!summary) throw new Error('追踪不存在或已清理')
      const text = await readFile(join(this.dir, fileOf(id)), 'utf8')
      const events: AgentTraceEvent[] = []
      for (const line of text.split('\n')) {
        if (!line) continue
        try { events.push(JSON.parse(line)) } catch { /* 异常退出的半行不影响其它事件 */ }
      }
      return { summary, events }
    })
  }
  clear(): Promise<void> {
    return this.serialize(async () => {
      for (const id of this.rows.keys()) await unlink(join(this.dir, fileOf(id))).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      })
      this.rows.clear(); this.dropped = 0; this.lastError = ''
      await this.saveIndex()
    })
  }
}
