import { describe, expect, it } from 'vitest'
import type { AgentTraceEvent } from '@fizz/plugin/agent-trace'
import type { SessionMessageFact } from '@fizz/plugin'
import { TraceTimingTracker, summarizeTimingBreakdown } from './timing'
import { buildDashboard, dayKeyOf, startOfLocalDay, type ConversationBrief } from './insight'
import { PriceBook } from './pricing'

const ev = (kind: string, at: number, data: Record<string, unknown> = {}, requestId = 'r1'): AgentTraceEvent => ({
  version: 1, sequence: at, conversationId: 'c1', requestId, kind, at, data
})

const msg = (overrides: Partial<SessionMessageFact> = {}): SessionMessageFact => ({
  id: 'm1', conversationId: 'c1', workspaceId: 'w1', role: 'assistant', createdAt: 1000,
  modelId: 'm-a', inputTokens: 1000, outputTokens: 200, totalTokens: 1200,
  toolCalls: 2, toolNames: ['read', 'grep'], textChars: 50,
  ...overrides
})

describe('TraceTimingTracker / summarizeTimingBreakdown', () => {
  it('并行工具按区间并集计时不相加，分段拆出模型等待/生成/工具/其他开销', () => {
    const tracker = new TraceTimingTracker()
    const events = [
      ev('turn-start', 1000),
      ev('step-start', 1000, { engineId: 'e1', step: 0 }),
      ev('step-first-output', 1500, { engineId: 'e1', step: 0, latencyMs: 500 }),
      // 两个并行工具 [1600, 1800] 与 [1700, 2000] → 并集 [1600, 2000] = 400ms，不是 200+300=500ms
      ev('tool-execute-start', 1600, { engineId: 'e1', step: 0, toolCallId: 't1' }),
      ev('tool-execute-start', 1700, { engineId: 'e1', step: 0, toolCallId: 't2' }),
      ev('tool-execute-end', 1800, { engineId: 'e1', step: 0, toolCallId: 't1' }),
      ev('tool-execute-end', 2000, { engineId: 'e1', step: 0, toolCallId: 't2' }),
      ev('step-end', 2100, { engineId: 'e1', step: 0, durationMs: 1100 }),
      ev('turn-end', 2300, { finishReason: 'done' })
    ]
    const completed = tracker.ingest(events)
    expect(completed).toEqual([{ requestId: 'r1', waitMs: 500, toolMs: 400, stepMs: 1100 }])
    // 再灌一次同批（模拟重复批次也不该重复累加已完成步骤）
    expect(tracker.ingest(events)).toEqual([])

    const breakdown = summarizeTimingBreakdown([{ durationMs: 1300, timing: { waitMs: 500, toolMs: 400, stepMs: 1100, modelCalls: 1 } }])
    expect(breakdown).toEqual({ waitMs: 500, generateMs: 200, toolMs: 400, otherMs: 200, totalMs: 1300, tracedTurns: 1, modelCalls: 1 })
  })
})

describe('buildDashboard', () => {
  it('汇总会话、Token、缓存、工具、计价、项目与热力图，不给未计价模型伪造 0 元', () => {
    const today = startOfLocalDay(Date.now())
    const day = (offset: number, hour = 10) => new Date(new Date(today).getFullYear(), new Date(today).getMonth(), new Date(today).getDate() + offset, hour).getTime()
    const since = startOfLocalDay(day(-6))
    const until = day(1)
    const conversations: ConversationBrief[] = [
      { id: 'c1', title: '会话A', workspaceId: 'w1', createdAt: day(-2), updatedAt: day(-1), messageCount: 6 },
      { id: 'c2', title: '会话B归档', workspaceId: 'w2', createdAt: day(-10), updatedAt: day(-1), messageCount: 4, archivedAt: day(-3) }
    ]
    const facts: SessionMessageFact[] = [
      msg({ id: 'u1', role: 'user', createdAt: day(-1, 9), inputTokens: undefined, outputTokens: undefined, totalTokens: undefined, toolCalls: 0 }),
      msg({ id: 'a1', createdAt: day(-1, 10), modelId: 'deepseek-chat', inputTokens: 10_000, cachedInputTokens: 4_000, outputTokens: 2_000, totalTokens: 12_000, contextTokens: 12_000, durationMs: 5_000 }),
      msg({ id: 'a2', createdAt: day(-1, 11), modelId: 'unpriced', inputTokens: 5_000, outputTokens: 1_000, totalTokens: 6_000, contextTokens: 18_000, durationMs: 3_000 }),
      msg({ id: 'old', conversationId: 'c2', createdAt: day(-20), inputTokens: 999_999, outputTokens: 999_999 })
    ]
    const data = buildDashboard({
      now: day(0, 12),
      range: { since, until },
      conversations,
      workspaces: [
        { id: 'w1', name: '项目一', path: '/p1' },
        { id: 'w2', name: '项目二', path: '/p2' }
      ],
      facts,
      traceRows: [],
      priceBook: new PriceBook({ 'deepseek-chat': '2,8,0.5' }),
      currency: '¥'
    })

    expect(data.kpis.conversations).toBe(1)
    expect(data.kpis.archivedConversations).toBe(0)
    expect(data.kpis.totalTokens).toBe(18_000)
    expect(data.kpis.turns).toBe(2)
    expect(data.kpis.toolCalls).toBe(4)
    expect(data.kpis.activeDurationMs).toBe(8_000)
    expect(data.kpis.cacheHitRate).toBeCloseTo(4_000 / 15_000, 6)
    // 计价费用：(10000-4000)*2 + 4000*0.5 + 2000*8 = 12000+2000+16000 = 30000 / 1e6 = 0.03；unpriced 模型不记 0 元进分母分子混淆
    expect(data.kpis.cost).toBeCloseTo(0.03, 8)
    expect(data.kpis.pricedConversations).toBe(1)
    expect(data.kpis.usageConversations).toBe(1)
    expect(data.tokens).toEqual({ freshInput: 11_000, cached: 4_000, output: 3_000 })
    expect(data.projects).toHaveLength(1)
    expect(data.projects[0]).toMatchObject({ workspaceId: 'w1', tokens: 18_000 })
    const c1 = data.conversations.find((c) => c.id === 'c1')!
    expect(c1.currentContextTokens).toBe(18_000)
    expect(c1.cost).toBeCloseTo(0.03, 8)
    // 热力图覆盖 84 天，范围内那天会话数为 1
    expect(data.heatmap.days).toHaveLength(84)
    const dayEntry = data.heatmap.days.find((d) => d.date === dayKeyOf(day(-1)))
    expect(dayEntry?.sessions).toBe(1)
  })

  it('完全没有配价时预估费用为 null（显示 —），而不是伪造 0', () => {
    const now = Date.now()
    const data = buildDashboard({
      now,
      range: { since: now - 86_400_000, until: now + 1 },
      conversations: [],
      workspaces: [],
      facts: [msg({ createdAt: now })],
      traceRows: [],
      priceBook: new PriceBook({}),
      currency: '¥'
    })
    expect(data.kpis.cost).toBeNull()
    expect(data.kpis.pricedConversations).toBe(0)
  })
})
