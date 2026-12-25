/**
 * 上下文洞察的纯聚合层：所有指标口径、项目/会话分布、费用汇总都在插件内完成。
 *
 * 输入只是宿主通用服务给出的原始事实（会话摘要 + 逐条消息用量/耗时事实 + 插件自己落盘的
 * 追踪摘要）；本模块不读写文件、不访问网络，便于 Vitest 直接做确定性单测。
 */
import type { SessionMessageFact } from '@fizz/plugin'
import type { PriceBook } from './pricing'
import { summarizeTimingBreakdown, type TraceTimingTotals } from './timing'

export interface WorkspaceBrief {
  id: string
  name: string
  path: string
}

export interface ConversationBrief {
  id: string
  title: string
  workspaceId: string
  createdAt: number
  updatedAt: number
  messageCount: number
  archivedAt?: number
  modelId?: string
  backend?: string
  contextWindow?: number
  acpContextUsage?: { used: number; size?: number }
}

export interface TraceBrief {
  id: string
  conversationId: string
  startedAt: number
  updatedAt: number
  durationMs?: number
  timing?: TraceTimingTotals
}

export interface RangeSpec {
  since: number
  until: number
}

export interface SeriesPoint {
  key: string
  label: string
  tokens: number
  cost: number
  hasPriced: boolean
}

export interface HeatmapDay {
  date: string
  sessions: number
  tokens: number
}

export interface ProjectRow {
  workspaceId: string
  name: string
  path: string
  conversations: number
  tokens: number
  cost: number | null
}

export interface ConversationInsightRow {
  id: string
  title: string
  workspaceId: string
  workspaceName: string
  workspacePath: string
  createdAt: number
  updatedAt: number
  archived: boolean
  modelId?: string
  backend?: string
  messageCount: number
  turns: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cachedInputTokens: number
  currentContextTokens?: number
  contextWindow?: number
  durationMs: number
  toolCalls: number
  cost: number | null
  pricedTurns: number
  usageTurns: number
}

export interface DashboardData {
  generatedAt: number
  range: RangeSpec
  kpis: {
    conversations: number
    archivedConversations: number
    totalTokens: number
    inputTokens: number
    outputTokens: number
    turns: number
    cost: number | null
    currency: string
    pricedConversations: number
    usageConversations: number
    cacheHitRate: number | null
    cachedConversations: number
    toolCalls: number
    toolDurationMs: number | null
    activeDurationMs: number
    modelCalls: number
  }
  series: SeriesPoint[]
  heatmap: { start: string; end: string; days: HeatmapDay[] }
  tokens: { freshInput: number; cached: number; output: number }
  timing: { waitMs: number; generateMs: number; toolMs: number; otherMs: number; totalMs: number; tracedTurns: number }
  projects: ProjectRow[]
  conversations: ConversationInsightRow[]
  trace: { capturedTurns: number; modelCalls: number }
}

export function startOfLocalDay(at: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export function dayKeyOf(at: number): string {
  const d = new Date(at)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function monthKeyOf(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function nonNeg(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function tokenCountOf(fact: SessionMessageFact): number {
  if (typeof fact.totalTokens === 'number' && fact.totalTokens > 0) return fact.totalTokens
  return nonNeg(fact.inputTokens) + nonNeg(fact.outputTokens)
}

export interface DashboardInput {
  now: number
  range: RangeSpec
  conversations: ConversationBrief[]
  workspaces: WorkspaceBrief[]
  facts: SessionMessageFact[]
  traceRows: TraceBrief[]
  priceBook: PriceBook
  currency: string
}

export function buildDashboard(input: DashboardInput): DashboardData {
  const { range, priceBook } = input
  const since = Math.max(0, Math.min(range.since, range.until))
  const until = Math.max(since + 1, range.until)
  const daySpan = Math.max(1, Math.round((startOfLocalDay(until - 1) - startOfLocalDay(since)) / 86_400_000) + 1)
  const byMonth = daySpan > 370

  const workspaceMap = new Map(input.workspaces.map((w) => [w.id, w]))
  const rangeFacts = input.facts.filter((f) => f.createdAt >= since && f.createdAt < until)

  // 分段序列桶
  const buckets = new Map<string, SeriesPoint>()
  const sDay = new Date(startOfLocalDay(since))
  const eDay = new Date(startOfLocalDay(until - 1))
  if (byMonth) {
    const cursor = new Date(sDay.getFullYear(), sDay.getMonth(), 1)
    while (cursor.getTime() <= eDay.getTime()) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`
      buckets.set(key, { key, label: key.slice(5) + '月', tokens: 0, cost: 0, hasPriced: false })
      cursor.setMonth(cursor.getMonth() + 1)
      if (buckets.size > 600) break
    }
  } else {
    const cursor = new Date(sDay.getFullYear(), sDay.getMonth(), sDay.getDate())
    for (let i = 0; i < Math.min(daySpan, 370); i++) {
      const key = dayKeyOf(cursor.getTime())
      buckets.set(key, { key, label: `${cursor.getMonth() + 1}/${cursor.getDate()}`, tokens: 0, cost: 0, hasPriced: false })
      cursor.setDate(cursor.getDate() + 1)
    }
  }
  const bucketKeyFor = (at: number): string => (byMonth ? monthKeyOf(at) : dayKeyOf(at))

  // 会话行累计容器（先建 map 后面统一投影）
  interface ConvAcc {
    brief: ConversationBrief
    turns: number
    inputTokens: number
    outputTokens: number
    totalTokens: number
    cachedInputTokens: number
    currentContextTokens?: number
    contextLastAt: number
    durationMs: number
    toolCalls: number
    costSum: number
    pricedTurns: number
    usageTurns: number
    modelVotes: Map<string, number>
  }
  const convAcc = new Map<string, ConvAcc>()
  const ensureAcc = (brief: ConversationBrief): ConvAcc => {
    let acc = convAcc.get(brief.id)
    if (!acc) {
      acc = {
        brief, turns: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedInputTokens: 0,
        contextLastAt: 0, durationMs: 0, toolCalls: 0, costSum: 0, pricedTurns: 0, usageTurns: 0,
        modelVotes: new Map()
      }
      convAcc.set(brief.id, acc)
    }
    return acc
  }

  // 范围内新建的会话即使没有消息也纳入列表（不因改名等元数据更新把无活动的旧会话混进来）
  for (const brief of input.conversations) {
    if (brief.createdAt >= since && brief.createdAt < until) ensureAcc(brief)
  }

  let totalInput = 0
  let totalOutput = 0
  let totalTokens = 0
  let totalCached = 0
  let totalTurns = 0
  let totalDuration = 0
  let totalToolCalls = 0
  let costSum = 0
  let pricedConversationIds = new Set<string>()
  let usageConversationIds = new Set<string>()
  let cachedConversationIds = new Set<string>()
  const activeConversationIds = new Set<string>()

  // 热力图窗口：固定最近 12 周（84 天）到今天，与上方日期筛选解耦，便于一眼看长期活跃度
  const todayStart = startOfLocalDay(input.now)
  const heatStartDate = new Date(new Date(todayStart).getFullYear(), new Date(todayStart).getMonth(), new Date(todayStart).getDate() - 83)
  const heatStart = heatStartDate.getTime()
  const heatEnd = todayStart + 86_400_000
  const heatMap = new Map<string, { sessions: Set<string>; tokens: number }>()
  for (let i = 0; i < 84; i++) {
    const d = new Date(heatStartDate.getFullYear(), heatStartDate.getMonth(), heatStartDate.getDate() + i)
    heatMap.set(dayKeyOf(d.getTime()), { sessions: new Set(), tokens: 0 })
  }

  for (const fact of input.facts) {
    if (fact.createdAt >= heatStart && fact.createdAt < heatEnd) {
      const entry = heatMap.get(dayKeyOf(fact.createdAt))
      if (entry) {
        entry.sessions.add(fact.conversationId)
        entry.tokens += tokenCountOf(fact)
      }
    }
    if (fact.createdAt < since || fact.createdAt >= until) continue
    activeConversationIds.add(fact.conversationId)
    let acc = convAcc.get(fact.conversationId)
    if (!acc) {
      const fallbackBrief: ConversationBrief = {
        id: fact.conversationId,
        title: '（未登记会话）',
        workspaceId: fact.workspaceId,
        createdAt: fact.createdAt,
        updatedAt: fact.createdAt,
        messageCount: 0
      }
      acc = ensureAcc(fallbackBrief)
    }
    acc.toolCalls += fact.toolCalls
    totalToolCalls += fact.toolCalls
    if (fact.contextTokens !== undefined && fact.createdAt >= acc.contextLastAt) {
      acc.currentContextTokens = fact.contextTokens
      acc.contextLastAt = fact.createdAt
    }
    if (fact.modelId) acc.modelVotes.set(fact.modelId, (acc.modelVotes.get(fact.modelId) ?? 0) + 1)

    if (fact.role !== 'assistant') continue
    totalTurns += 1
    acc.turns += 1
    const inputT = nonNeg(fact.inputTokens)
    const outputT = nonNeg(fact.outputTokens)
    const cachedT = Math.min(inputT, nonNeg(fact.cachedInputTokens))
    totalInput += inputT
    totalOutput += outputT
    totalCached += cachedT
    acc.inputTokens += inputT
    acc.outputTokens += outputT
    acc.cachedInputTokens += cachedT
    if (fact.inputTokens !== undefined || fact.outputTokens !== undefined) {
      totalTokens += tokenCountOf(fact)
      acc.totalTokens += tokenCountOf(fact)
      usageConversationIds.add(fact.conversationId)
      acc.usageTurns += 1
    }
    if (cachedT > 0) cachedConversationIds.add(fact.conversationId)
    const dur = fact.durationMs
    if (typeof dur === 'number' && Number.isFinite(dur) && dur >= 0) {
      totalDuration += dur
      acc.durationMs += dur
    }
    const cost = priceBook.costOf(fact)
    if (cost !== null) {
      costSum += cost
      pricedConversationIds.add(fact.conversationId)
      acc.costSum += cost
      acc.pricedTurns += 1
    }
    const key = bucketKeyFor(fact.createdAt)
    const bucket = buckets.get(key)
    if (bucket) {
      if (fact.inputTokens !== undefined || fact.outputTokens !== undefined) bucket.tokens += tokenCountOf(fact)
      if (cost !== null) {
        bucket.cost += cost
        bucket.hasPriced = true
      }
    }
  }
  // 范围内追踪行（耗时构成、工具执行时长、模型调用次数）
  const rangeTraceRows = input.traceRows.filter((row) => {
    const start = row.startedAt || row.updatedAt
    return start < until && row.updatedAt >= since
  })
  const timingBreakdown = summarizeTimingBreakdown(rangeTraceRows)
  const toolDurationMs = rangeTraceRows.some((row) => row.timing && row.timing.toolMs > 0) ? timingBreakdown.toolMs : null
  const tracedModelCalls = timingBreakdown.modelCalls

  const conversations: ConversationInsightRow[] = []
  const projectTokens = new Map<string, { tokens: number; costSum: number; priced: boolean; convIds: Set<string> }>()
  for (const acc of convAcc.values()) {
    const brief = acc.brief
    const ws = workspaceMap.get(brief.workspaceId)
    let bestModel: string | undefined
    let bestVotes = 0
    for (const [model, votes] of acc.modelVotes) {
      if (votes > bestVotes) {
        bestVotes = votes
        bestModel = model
      }
    }
    const currentContextTokens = acc.currentContextTokens ?? brief.acpContextUsage?.used
    conversations.push({
      id: brief.id,
      title: brief.title,
      workspaceId: brief.workspaceId,
      workspaceName: ws?.name ?? '未关联项目',
      workspacePath: ws?.path ?? '',
      createdAt: brief.createdAt,
      updatedAt: brief.updatedAt,
      archived: Boolean(brief.archivedAt),
      ...(bestModel ?? brief.modelId ? { modelId: bestModel ?? brief.modelId } : {}),
      ...(brief.backend ? { backend: brief.backend } : {}),
      messageCount: brief.messageCount,
      turns: acc.turns,
      inputTokens: acc.inputTokens,
      outputTokens: acc.outputTokens,
      totalTokens: acc.totalTokens,
      cachedInputTokens: acc.cachedInputTokens,
      ...(currentContextTokens !== undefined ? { currentContextTokens } : {}),
      ...(brief.contextWindow ? { contextWindow: brief.contextWindow } : {}),
      durationMs: acc.durationMs,
      toolCalls: acc.toolCalls,
      cost: acc.pricedTurns > 0 ? acc.costSum : null,
      pricedTurns: acc.pricedTurns,
      usageTurns: acc.usageTurns
    })

    // 项目分布只统计该范围内有真实活动的会话
    if (!activeConversationIds.has(brief.id) && acc.totalTokens === 0 && acc.turns === 0) continue
    const p = projectTokens.get(brief.workspaceId) ?? { tokens: 0, costSum: 0, priced: false, convIds: new Set<string>() }
    p.tokens += acc.totalTokens
    if (acc.pricedTurns > 0) {
      p.costSum += acc.costSum
      p.priced = true
    }
    if (activeConversationIds.has(brief.id) || acc.turns > 0) p.convIds.add(brief.id)
    projectTokens.set(brief.workspaceId, p)
  }
  conversations.sort((a, b) => b.updatedAt - a.updatedAt)

  const projects: ProjectRow[] = [...projectTokens.entries()]
    .map(([workspaceId, p]) => {
      const ws = workspaceMap.get(workspaceId)
      return {
        workspaceId,
        name: ws?.name ?? workspaceId,
        path: ws?.path ?? '',
        conversations: p.convIds.size,
        tokens: p.tokens,
        cost: p.priced ? p.costSum : null
      }
    })
    .sort((a, b) => b.tokens - a.tokens)

  // `conversations` 中每一项都与所选范围有交集（范围内创建，或范围内有消息活动）
  const rangeConversations = conversations.length
  const rangeArchived = conversations.filter((row) => row.archived).length

  const heatmapDays: HeatmapDay[] = [...heatMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, value]) => ({ date, sessions: value.sessions.size, tokens: value.tokens }))

  const currency = (input.currency || '¥').slice(0, 8)
  const cacheHitRate = totalInput > 0 ? totalCached / totalInput : null

  return {
    generatedAt: input.now,
    range: { since, until },
    kpis: {
      conversations: rangeConversations,
      archivedConversations: rangeArchived,
      totalTokens,
      inputTokens: totalInput,
      outputTokens: totalOutput,
      turns: totalTurns,
      cost: pricedConversationIds.size > 0 ? costSum : null,
      currency,
      pricedConversations: pricedConversationIds.size,
      usageConversations: usageConversationIds.size,
      cacheHitRate,
      cachedConversations: cachedConversationIds.size,
      toolCalls: totalToolCalls,
      toolDurationMs,
      activeDurationMs: totalDuration,
      modelCalls: tracedModelCalls
    },
    series: [...buckets.values()],
    heatmap: { start: dayKeyOf(heatStart), end: dayKeyOf(todayStart), days: heatmapDays },
    tokens: {
      freshInput: Math.max(0, totalInput - totalCached),
      cached: Math.min(totalInput, totalCached),
      output: totalOutput
    },
    timing: {
      waitMs: timingBreakdown.waitMs,
      generateMs: timingBreakdown.generateMs,
      toolMs: timingBreakdown.toolMs,
      otherMs: timingBreakdown.otherMs,
      totalMs: timingBreakdown.totalMs,
      tracedTurns: timingBreakdown.tracedTurns
    },
    projects,
    conversations,
    trace: { capturedTurns: input.traceRows.length, modelCalls: tracedModelCalls }
  }
}
