/**
 * 上下文洞察（插件 id 沿用 `agent-trace`，保留启用状态、数据目录与既有配置）。
 *
 * 宿主只提供通用能力：
 * - `ctx.sessions`：工作区 / 会话摘要 / 会话详情 / 逐条消息用量事实（只读）；
 * - `ctx.trace`：通用只读诊断追踪批次订阅与脱敏清洗；
 * - `ctx.storage` / `ctx.stream` / `ctx.rpc`。
 *
 * 设置项只在 `plugin.json` 的静态 `settings` 声明。
 * 所有洞察口径（Token 汇总、缓存命中率、分段耗时、模型计价、项目与会话排行）都在本插件内计算。
 */
import type { AgentTraceBatch, AgentTraceCapture } from '@fizz/plugin/agent-trace'
import { TraceStore } from './store'
import { PriceBook } from './pricing'
import { buildDashboard, startOfLocalDay, type ConversationBrief, type WorkspaceBrief } from './insight'

interface PluginCtx {
  inject(deps: string[], fn: (ctx: PluginCtx) => void | (() => void)): unknown
  rpc: { handle(name: string, handler: (payload: any) => unknown, options?: { timeoutMs?: number }): unknown }
  storage: { resolve(rel: string): string }
  sessions: {
    listWorkspaces(): Promise<WorkspaceBrief[]>
    listConversations(options?: { workspaceId?: string }): Promise<ConversationBrief[]>
    getConversation(id: string): Promise<any>
    listMessageFacts(query?: { since?: number; until?: number; conversationIds?: string[] }): Promise<any>
  }
  trace: {
    subscribe(listener: (batch: AgentTraceBatch) => void | Promise<void>, mode?: AgentTraceCapture): unknown
    sanitize(value: unknown, mode?: AgentTraceCapture): unknown
  }
  stream?: { emit(event: string, data: unknown): void }
}

function numberSetting(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function captureMode(value: unknown): AgentTraceCapture {
  return value === 'redacted' || value === 'detailed' ? value : 'metrics'
}

function resolveRange(payload: unknown, now: number): { since: number; until: number } {
  const p = (payload && typeof payload === 'object' ? payload : {}) as { since?: unknown; until?: unknown }
  const todayStart = startOfLocalDay(now)
  const defaultSince = new Date(new Date(todayStart).getFullYear(), new Date(todayStart).getMonth(), new Date(todayStart).getDate() - 29).getTime()
  let since = typeof p.since === 'number' && Number.isFinite(p.since) ? p.since : defaultSince
  let until = typeof p.until === 'number' && Number.isFinite(p.until) ? p.until : now + 1
  since = Math.max(0, Math.min(since, until - 1))
  // 最多向前看 3 年，防止误传超大时间跨度拖垮读盘
  until = Math.min(until, since + 3 * 366 * 86_400_000)
  return { since, until }
}

export default {
  name: 'agent-trace',
  apply(ctx: PluginCtx, config: Record<string, unknown> = {}) {
    ctx.inject(['storage', 'rpc', 'sessions', 'trace'], (c) => {

      const capture = captureMode(config.capture)
      const store = new TraceStore(c.storage.resolve('traces'), {
        retentionDays: numberSetting(config.retentionDays, 7, 1, 90),
        maxBytes: numberSetting(config.maxMiB, 128, 8, 512) * 1024 * 1024
      })
      const priceBook = new PriceBook(config.priceRules)
      const currency = typeof config.currency === 'string' && config.currency.trim() ? config.currency.trim() : '¥'

      // dashboard 在追踪活跃期每 1.2s 左右合并刷新一次；listMessageFacts 需要读历史文件，
      // 同一窗口 10 秒内复用同一次查询，避免追踪落盘广播反复触发全盘会话扫描。
      let factsCache: { key: string; at: number; value: ReturnType<PluginCtx['sessions']['listMessageFacts']> } | undefined
      const cachedFacts = (since: number, until: number) => {
        const key = `${since}:${until}`
        if (!factsCache || factsCache.key !== key || Date.now() - factsCache.at > 10_000) {
          factsCache = { key, at: Date.now(), value: c.sessions.listMessageFacts({ since, until }) }
        }
        return factsCache.value
      }

      let lastBroadcast = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      let disposed = false
      const notifyFrontend = (): void => {
        if (disposed || !c.stream) return
        const now = Date.now()
        if (now - lastBroadcast >= 2500) {
          lastBroadcast = now
          c.stream.emit('insight-changed', { at: now })
        } else if (!timer) {
          timer = setTimeout(() => {
            timer = undefined
            lastBroadcast = Date.now()
            if (!disposed) c.stream?.emit('insight-changed', { at: lastBroadcast })
          }, Math.max(100, 2500 - (now - lastBroadcast)))
          timer.unref?.()
        }
      }

      c.trace.subscribe(async (batch) => {
        await store.ingest(batch)
        notifyFrontend()
      }, capture)

      c.rpc.handle('dashboard', async (payload) => {
        const now = Date.now()
        const range = resolveRange(payload, now)
        const todayStart = startOfLocalDay(now)
        const heatStart = new Date(new Date(todayStart).getFullYear(), new Date(todayStart).getMonth(), new Date(todayStart).getDate() - 83).getTime()
        const factsSince = Math.min(range.since, heatStart)
        const factsUntil = Math.max(range.until, todayStart + 86_400_000)

        const [conversations, workspaces, traceList, facts] = await Promise.all([
          c.sessions.listConversations(),
          c.sessions.listWorkspaces(),
          store.list(),
          cachedFacts(factsSince, factsUntil)
        ])
        return buildDashboard({
          now,
          range,
          conversations,
          workspaces,
          facts,
          traceRows: traceList.rows,
          priceBook,
          currency
        })
      }, { timeoutMs: 120_000 })

      // 单个会话的详情：消息按 capture 档位经宿主通用清洗器脱敏；正文只截必要片段。
      c.rpc.handle('conversationDetail', async (payload) => {
        const id = typeof payload?.id === 'string' ? payload.id.trim() : ''
        if (!id || id.length > 256) throw new Error('无效会话 ID')
        const conversation = await c.sessions.getConversation(id)
        if (!conversation) throw new Error('会话不存在或已删除')
        const traceRows = (await store.list()).rows.filter((row) => row.conversationId === id).slice(0, 50)
        // 只对内容字段逐项调用通用清洗器。不能把整个响应丢给 sanitize：它有 1024 节点 /
        // 64 元素预算，长会话会被截成 "[SIZE LIMIT]" 字符串，前端读 messages/parts 直接崩。
        const sanitizeField = (key: string, value: unknown): unknown => {
          const safe = c.trace.sanitize({ [key]: value }, capture)
          return safe && typeof safe === 'object' ? (safe as Record<string, unknown>)[key] : undefined
        }
        const sanitizeBag = (value: Record<string, unknown>): Record<string, unknown> => {
          const safe = c.trace.sanitize(value, capture)
          return safe && typeof safe === 'object' ? safe as Record<string, unknown> : {}
        }
        return {
          id: conversation.id,
          title: sanitizeField('title', conversation.title),
          workspaceId: conversation.workspaceId,
          modelId: conversation.modelId,
          backend: conversation.backend,
          createdAt: conversation.createdAt,
          updatedAt: conversation.updatedAt,
          archivedAt: conversation.archivedAt,
          contextWindow: conversation.contextWindow,
          messageCount: Array.isArray(conversation.messages) ? conversation.messages.length : 0,
          messages: (Array.isArray(conversation.messages) ? conversation.messages : []).slice(-100).map((m: any) => ({
            id: m.id,
            role: m.role,
            createdAt: m.createdAt,
            durationMs: m.usage?.durationMs ?? m.durationMs,
            usage: m.usage
              ? {
                  inputTokens: m.usage.inputTokens,
                  outputTokens: m.usage.outputTokens,
                  totalTokens: m.usage.totalTokens,
                  cachedInputTokens: m.usage.cachedInputTokens,
                  reasoningTokens: m.usage.reasoningTokens,
                  contextTokens: m.usage.contextTokens
                }
              : undefined,
            parts: (Array.isArray(m.parts) ? m.parts : [])
              .filter((part: any) => part && (part.type === 'text' || part.type === 'tool-call' || part.type === 'compaction-summary'))
              .slice(0, 40)
              .map((part: any) => {
                if (part.type === 'tool-call') {
                  const bag = sanitizeBag({ input: part.input, output: part.output })
                  return { type: 'tool-call', toolCallId: part.toolCallId, toolName: part.toolName, input: bag.input, output: bag.output }
                }
                const bag = sanitizeBag({ text: part.text })
                return { type: part.type, text: bag.text }
              })
          })),
          traces: traceRows.map((row) => {
            const safe = c.trace.sanitize({ trace: row }, capture)
            const wrapped = safe && typeof safe === 'object' ? (safe as Record<string, unknown>).trace : undefined
            return wrapped && typeof wrapped === 'object' ? wrapped : row
          })
        }
      }, { timeoutMs: 60_000 })

      // 原有追踪只读查询 / 清理能力保留（供洞察页内的追踪明细与数据清理使用）
      c.rpc.handle('list', async () => ({ ...(await store.list()), capture }))
      c.rpc.handle('detail', (payload) => {
        if (typeof payload?.id !== 'string' || payload.id.length > 256) throw new Error('无效追踪 ID')
        return store.detail(payload.id)
      })
      c.rpc.handle('clear', async (payload) => {
        if (payload?.confirm !== true) throw new Error('请确认清理追踪记录')
        await store.clear()
        notifyFrontend()
        return { ok: true }
      })

      return () => {
        disposed = true
        if (timer) clearTimeout(timer)
      }
    })
  }
}
