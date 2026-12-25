/**
 * 上下文洞察 —— 插件前端半。
 *
 * UI 原语全部复用宿主 shadcn/ui（`@fizz/ui/*`，构建时映射到宿主组件），
 * 图表使用宿主同一份 `recharts`，热力图使用第三方组件 `react-activity-calendar`，不手写日历格子。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity as ActivityIcon,
  ArrowUpRight,
  Calendar as CalendarIcon,
  ChevronDown,
  Clock,
  Database,
  Download,
  Folder,
  MessageSquare,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  X
} from 'lucide-react'
import { ActivityCalendar, type Activity } from 'react-activity-calendar'
import 'react-activity-calendar/tooltips.css'
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, XAxis, YAxis } from 'recharts'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@fizz/ui/card'
import { Calendar } from '@fizz/ui/calendar'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@fizz/ui/chart'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@fizz/ui/tooltip'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { PluginClientRenderContext } from '@fizz/agent-kit/features/plugins/plugin-client'
import type { AgentTraceEvent } from '@fizz/contracts'
import type { DashboardData, ConversationInsightRow } from '../server/insight'
import type { TraceSummary } from '../server/store'
import { traceNodes, type TraceNode } from '../shared/view-model'
import { messages } from '../locales'

export { messages }

type Tr = (key: string, vars?: Record<string, string | number>) => string
type Rpc = <T = unknown>(method: string, payload?: unknown) => Promise<T>

function calendarLabels(language: 'zh' | 'en'): { months: string[]; weekdays: string[] } {
  const lang = language === 'en' ? 'en-US' : 'zh-CN'
  try {
    const monthFmt = new Intl.DateTimeFormat(lang, { month: 'short' })
    const weekdayFmt = new Intl.DateTimeFormat(lang, { weekday: 'long' })
    return {
      months: Array.from({ length: 12 }, (_, i) => monthFmt.format(new Date(2024, i, 1))),
      weekdays: Array.from({ length: 7 }, (_, i) => weekdayFmt.format(new Date(2024, 0, 7 + i)))
    }
  } catch {
    return {
      months: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
      weekdays: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
    }
  }
}

const COLORS = {
  token: '#3b82f6',
  cost: '#22c55e',
  freshInput: '#3b82f6',
  cached: '#22c55e',
  output: '#8b5cf6',
  wait: '#3b82f6',
  generate: '#8b5cf6',
  tool: '#14b8a6',
  other: '#64748b'
}

function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return '0'
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return Math.round(n).toLocaleString()
}

function formatDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
  return `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`
}

function formatCost(cost: number | null, currency: string): string {
  if (cost === null || !Number.isFinite(cost)) return '—'
  if (cost > 0 && cost < 0.001) return `${currency}${cost.toFixed(6)}`
  if (cost < 1) return `${currency}${cost.toFixed(4)}`
  return `${currency}${cost.toFixed(2)}`
}

function dateInputValue(at: number): string {
  const d = new Date(at)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function startOfDay(at: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function presetRange(preset: 'today' | '7d' | '30d'): { since: number; until: number } {
  const now = Date.now()
  const today = startOfDay(now)
  const offset = preset === 'today' ? 0 : preset === '7d' ? 6 : 29
  const sinceDate = new Date(new Date(today).getFullYear(), new Date(today).getMonth(), new Date(today).getDate() - offset)
  return { since: sinceDate.getTime(), until: now + 1 }
}

function relativeTime(at: number, tr: Tr): string {
  const diff = Math.max(0, Date.now() - at)
  if (diff < 60_000) return tr('刚刚')
  if (diff < 3_600_000) return tr('{n} 分钟前', { n: Math.floor(diff / 60_000) })
  if (diff < 86_400_000) return tr('{n} 小时前', { n: Math.floor(diff / 3_600_000) })
  return dateInputValue(at)
}

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function useIsDark(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : true
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    setDark(root.classList.contains('dark'))
    const observer = new MutationObserver(() => setDark(root.classList.contains('dark')))
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return dark
}

interface PieSlice {
  key: string
  label: string
  value: number
  display: string
  color: string
}

function DonutPanel({
  icon,
  title,
  rightLabel,
  slices,
  totalLabel,
  centerName,
  emptyText,
  twoColumns,
  config
}: {
  icon: React.ReactNode
  title: string
  rightLabel?: string
  slices: PieSlice[]
  totalLabel: string
  centerName: string
  emptyText?: string
  twoColumns?: boolean
  config: Record<string, { label: string; color: string }>
}) {
  const hasData = slices.some((s) => s.value > 0)
  const total = slices.reduce((sum, s) => sum + s.value, 0)
  const ringData = hasData
    ? slices.filter((s) => s.value > 0)
    : [{ key: 'empty', label: '', value: 1, display: '—', color: 'var(--muted)' }]

  return (
    <Card className="min-w-0 gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex w-full items-center justify-between text-sm font-medium">
          <span className="flex items-center gap-2 text-foreground">{icon}{title}</span>
          {rightLabel ? <span className="text-xs font-normal text-muted-foreground">{rightLabel}</span> : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 items-center px-4">
        {!hasData && !twoColumns && emptyText ? (
          <div className="flex h-40 w-full items-center justify-center text-center text-sm text-muted-foreground">{emptyText}</div>
        ) : (
          <div className="flex w-full flex-col items-center gap-4 sm:flex-row sm:gap-6">
            <div className="relative h-36 w-36 shrink-0">
              <ChartContainer config={config} className="h-full w-full aspect-square">
                <PieChart>
                  <Pie data={ringData} dataKey="value" nameKey="key" innerRadius={46} outerRadius={66} strokeWidth={0}>
                    {ringData.map((entry) => (
                      <Cell key={entry.key} fill={entry.color} />
                    ))}
                  </Pie>
                  {hasData ? <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="key" />} /> : null}
                </PieChart>
              </ChartContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="max-w-24 truncate text-sm font-semibold text-foreground">{hasData ? totalLabel : '—'}</span>
                <span className="text-[11px] text-muted-foreground">{centerName}</span>
              </div>
            </div>
            <div className={cn('grid w-full min-w-0 flex-1 gap-x-6 gap-y-3', twoColumns ? 'grid-cols-2' : 'grid-cols-1')}>
              {slices.map((s) => {
                const pct = total > 0 ? Math.round((s.value / total) * 100) : 0
                return (
                  <div key={s.key} className={cn('min-w-0', twoColumns ? 'flex items-center justify-between gap-2 text-xs' : 'space-y-1')}>
                    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                      <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: s.color }} />
                      <span className="truncate text-xs">{s.label}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-foreground">
                      {hasData ? (twoColumns ? s.display : `${s.display} · ${pct}%`) : '—'}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function TraceNodesList({ nodes, tr }: { nodes: TraceNode[]; tr: Tr }) {
  if (!nodes.length) return <p className="py-8 text-center text-sm text-muted-foreground">{tr('该追踪暂无节点事件')}</p>
  return (
    <div className="space-y-1.5">
      {nodes.slice(0, 300).map((node) => (
        <details key={node.id} className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-1.5 text-xs">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2">
              <span className={cn('size-1.5 shrink-0 rounded-full', node.failed ? 'bg-destructive' : 'bg-primary')} />
              <span className="truncate font-medium text-foreground">{node.name || node.kind}</span>
              <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-normal">{node.kind}</Badge>
            </span>
            <span className="flex shrink-0 items-center gap-3 text-muted-foreground">
              {node.durationMs !== undefined ? <span>{formatDuration(node.durationMs)}</span> : null}
              <span>{clockTime(node.at)}</span>
            </span>
          </summary>
          <pre className="mt-2 max-h-56 overflow-auto rounded bg-background p-2 text-[11px] text-muted-foreground">
            {JSON.stringify(node.data, null, 2)}
          </pre>
        </details>
      ))}
    </div>
  )
}

function exportTraceJson(detail: { summary: TraceSummary; events: AgentTraceEvent[] }, saveFile: PluginClientRenderContext['saveFile']) {
  const bytes = new TextEncoder().encode(JSON.stringify(detail, null, 2))
  void saveFile(`trace-${detail.summary.id.slice(0, 8)}.json`, bytes)
}

function TraceInspectorDialog({
  open,
  onOpenChange,
  rpc,
  saveFile,
  tr
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  rpc: Rpc
  saveFile: PluginClientRenderContext['saveFile']
  tr: Tr
}) {
  const [list, setList] = useState<{ rows: TraceSummary[]; dropped: number; lastError: string } | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<{ summary: TraceSummary; events: AgentTraceEvent[] } | null>(null)
  const [error, setError] = useState('')

  const loadList = useCallback(async () => {
    try {
      setList(await rpc('list'))
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [rpc])

  useEffect(() => {
    if (!open) return
    setSelected(null)
    setDetail(null)
    void loadList()
  }, [open, loadList])

  useEffect(() => {
    if (!selected || !open) return
    let cancelled = false
    void rpc<{ summary: TraceSummary; events: AgentTraceEvent[] }>('detail', { id: selected })
      .then((res) => { if (!cancelled) setDetail(res) })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
    return () => { cancelled = true }
  }, [selected, open, rpc])

  const nodes = useMemo(() => (detail ? traceNodes(detail.events) : []), [detail])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-4xl">
        <DialogHeader className="shrink-0 pr-10">
          <DialogTitle>{tr('会话追踪明细')}</DialogTitle>
          <DialogDescription>
            {tr('只读诊断记录；Token 与费用统计不依赖追踪明细，明细用于排查模型与工具执行过程。')}
          </DialogDescription>
        </DialogHeader>
        {error ? <p className="shrink-0 text-xs text-destructive">{error}</p> : null}
        <div className="grid h-[62vh] min-h-0 grid-cols-1 gap-3 overflow-hidden md:grid-cols-[280px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
          <div className="h-40 min-h-0 overflow-y-auto rounded-lg border border-border/60 md:h-full">
            <div className="space-y-1 p-1.5">
              {(list?.rows ?? []).map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setSelected(row.id)}
                  className={cn(
                    'w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent/60',
                    selected === row.id && 'bg-accent'
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">{row.id.slice(0, 10)}</span>
                    <Badge variant={row.status === 'done' ? 'secondary' : 'outline'} className="h-4 px-1 text-[10px]">{row.status}</Badge>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>{new Date(row.startedAt).toLocaleString()}</span>
                    <span>{row.durationMs !== undefined ? formatDuration(row.durationMs) : ''}</span>
                  </div>
                </button>
              ))}
              {list && list.rows.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">{tr('暂无追踪记录')}</p>
              ) : null}
            </div>
          </div>
          <div className="flex min-h-0 flex-col rounded-lg border border-border/60">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
              <span className="text-xs text-muted-foreground">
                {detail ? tr('{n} 个节点', { n: nodes.length }) : tr('选择左侧一条追踪查看时间线')}
              </span>
              {detail ? (
                <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => exportTraceJson(detail, saveFile)}>
                  <Download className="size-3.5" />{tr('导出 JSON')}
                </Button>
              ) : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <TraceNodesList nodes={nodes} tr={tr} />
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

interface ConversationDetailResponse {
  id: string
  title: string
  modelId?: string
  createdAt: number
  updatedAt: number
  messageCount: number
  messages: Array<{
    id: string
    role: string
    createdAt: number
    durationMs?: number
    usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number; cachedInputTokens?: number }
    parts: Array<{ type: string; text?: string; toolName?: string; input?: unknown; output?: unknown }>
  }>
  traces: TraceSummary[]
}

function ConversationDetailDialog({
  conversationId,
  onClose,
  rpc,
  saveFile,
  openConversation,
  tr
}: {
  conversationId: string | null
  onClose: () => void
  rpc: Rpc
  saveFile: PluginClientRenderContext['saveFile']
  openConversation: (conversationId: string, workspaceId?: string) => void
  tr: Tr
}) {
  const [data, setData] = useState<ConversationDetailResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [traceDetail, setTraceDetail] = useState<{ summary: TraceSummary; events: AgentTraceEvent[] } | null>(null)

  useEffect(() => {
    setTraceDetail(null)
    setData(null)
    if (!conversationId) return
    let cancelled = false
    setLoading(true)
    setError('')
    void rpc<ConversationDetailResponse>('conversationDetail', { id: conversationId })
      .then((res) => {
        if (cancelled) return
        setData({
          ...res,
          messages: Array.isArray(res?.messages)
            ? res.messages.map((m) => ({ ...m, parts: Array.isArray(m?.parts) ? m.parts : [] }))
            : [],
          traces: Array.isArray(res?.traces) ? res.traces : []
        })
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [conversationId, rpc])

  const nodes = useMemo(() => (traceDetail ? traceNodes(traceDetail.events) : []), [traceDetail])

  return (
    <Dialog open={Boolean(conversationId)} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader className="shrink-0 pr-10">
          <DialogTitle className="truncate">{data?.title ?? tr('会话详情')}</DialogTitle>
          <DialogDescription className="truncate">
            {data ? `${data.modelId ?? ''} · ${new Date(data.createdAt).toLocaleString()} · ${tr('共 {n} 条消息', { n: data.messageCount })}` : ''}
          </DialogDescription>
        </DialogHeader>
        {loading ? <p className="py-10 text-center text-sm text-muted-foreground">{tr('正在加载…')}</p> : null}
        {error ? <p className="py-6 text-sm text-destructive">{error}</p> : null}
        {data ? (
          <>
            <Tabs defaultValue="messages" className="flex h-[60vh] min-h-0 flex-col">
              <div className="flex shrink-0 items-center justify-between gap-2">
                <TabsList>
                  <TabsTrigger value="messages">{tr('最近消息')}</TabsTrigger>
                  <TabsTrigger value="traces">{tr('追踪记录')} ({data.traces.length})</TabsTrigger>
                </TabsList>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 text-xs"
                  onClick={() => {
                    onClose()
                    openConversation(data.id)
                  }}
                >
                  <ArrowUpRight className="size-3.5" />{tr('打开会话')}
                </Button>
              </div>
              <TabsContent value="messages" className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <div className="space-y-2 pr-3">
                    {data.messages.map((m) => (
                      <div key={m.id} className="rounded-lg border border-border/60 p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                          <span className="font-medium text-foreground">{m.role === 'user' ? tr('用户') : tr('助手')}</span>
                          <span>
                            {clockTime(m.createdAt)}
                            {m.usage ? ` · ${formatCompact(m.usage.totalTokens ?? (m.usage.inputTokens ?? 0) + (m.usage.outputTokens ?? 0))} Token` : ''}
                            {m.durationMs !== undefined ? ` · ${formatDuration(m.durationMs)}` : ''}
                          </span>
                        </div>
                        <div className="mt-2 space-y-1.5">
                          {(Array.isArray(m.parts) ? m.parts : []).map((part, idx) => {
                            if (!part || typeof part !== 'object') return null
                            if (part.type === 'text') {
                              return <p key={idx} className="whitespace-pre-wrap break-words text-foreground">{part.text}</p>
                            }
                            if (part.type === 'compaction-summary') {
                              return <p key={idx} className="text-muted-foreground">{tr('上下文压缩摘要')}</p>
                            }
                            if (part.type === 'tool-call') {
                              const inputText = typeof part.input === 'string' ? part.input : JSON.stringify(part.input)
                              return (
                                <div key={idx} className="rounded bg-muted/40 px-2 py-1">
                                  <span className="font-medium text-foreground">{part.toolName ?? 'tool'}</span>
                                  {inputText && inputText !== '[NOT CAPTURED]' ? (
                                    <span className="ml-2 text-muted-foreground">{inputText.slice(0, 240)}</span>
                                  ) : null}
                                </div>
                              )
                            }
                            return null
                          })}
                        </div>
                      </div>
                    ))}
                    {data.messages.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{tr('暂无消息')}</p> : null}
                  </div>
                </div>
              </TabsContent>
              <TabsContent value="traces" className="mt-2 flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {traceDetail ? (
                    <div className="space-y-2 pr-3">
                      <div className="flex items-center justify-between">
                        <Button size="sm" variant="ghost" onClick={() => setTraceDetail(null)}>{tr('返回追踪列表')}</Button>
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => exportTraceJson(traceDetail, saveFile)}>
                          {tr('导出 JSON')}
                        </Button>
                      </div>
                      <TraceNodesList nodes={nodes} tr={tr} />
                    </div>
                  ) : data.traces.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">{tr('该会话暂未有落盘的追踪记录')}</p>
                  ) : (
                    <div className="space-y-1.5 pr-3">
                      {data.traces.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          onClick={() => {
                            void rpc<{ summary: TraceSummary; events: AgentTraceEvent[] }>('detail', { id: row.id }).then(setTraceDetail)
                          }}
                          className="flex w-full items-center justify-between rounded-md border border-border/60 px-3 py-2 text-left text-xs hover:bg-accent/50"
                        >
                          <span className="text-foreground">{new Date(row.startedAt).toLocaleString()}</span>
                          <span className="text-muted-foreground">
                            {row.steps} {tr('步')} · {row.tools} {tr('工具')} · {row.durationMs !== undefined ? formatDuration(row.durationMs) : row.status}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

export function ContextInsightPage(ctx: PluginClientRenderContext) {
  const { rpc, subscribe, notify, saveFile, openConversation, openPluginSettings } = ctx
  const tr: Tr = useCallback(
    (key, vars) => ctx.i18n.t(key, vars),
    [ctx.i18n]
  )
  const dark = useIsDark()

  const [preset, setPreset] = useState<'today' | '7d' | '30d' | 'custom'>('30d')
  const [range, setRange] = useState(() => presetRange('30d'))
  const [dateOpen, setDateOpen] = useState(false)
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [heatMode, setHeatMode] = useState<'sessions' | 'tokens'>('tokens')
  const [sortBy, setSortBy] = useState<'updated' | 'tokens' | 'context'>('updated')
  const [search, setSearch] = useState('')
  const [archivedFilter, setArchivedFilter] = useState<'all' | 'active' | 'archived'>('all')
  const [workspaceFilter, setWorkspaceFilter] = useState<string>('all')
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [traceOpen, setTraceOpen] = useState(false)
  const [detailConvId, setDetailConvId] = useState<string | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [clearBusy, setClearBusy] = useState(false)
  const liveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    rpc<DashboardData>('dashboard', { since: range.since, until: range.until })
      .then((res) => {
        if (cancelled) return
        setData(res)
        setError('')
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [range.since, range.until, refreshTick, rpc])

  // 追踪落盘后服务端半广播 insight-changed：合并刷新，避免流式期间每个批次都全量拉一次
  useEffect(() => {
    const unsub = subscribe('insight-changed', () => {
      if (liveTimer.current) clearTimeout(liveTimer.current)
      liveTimer.current = setTimeout(() => setRefreshTick((n) => n + 1), 1200)
    })
    return () => {
      unsub()
      if (liveTimer.current) clearTimeout(liveTimer.current)
    }
  }, [subscribe])

  const applyPreset = (next: 'today' | '7d' | '30d') => {
    setPreset(next)
    setRange(presetRange(next))
  }

  const kpis = data?.kpis
  const currency = kpis?.currency ?? '¥'
  const rangeLabel = `${dateInputValue(range.since)} → ${dateInputValue(Math.max(range.since, range.until - 1))}`

  const tokenConfig = useMemo(
    () => ({
      freshInput: { label: tr('输入（未命中缓存）'), color: COLORS.freshInput },
      cached: { label: tr('缓存命中'), color: COLORS.cached },
      output: { label: tr('输出'), color: COLORS.output }
    }),
    [tr]
  )
  const timingConfig = useMemo(
    () => ({
      wait: { label: tr('模型等待'), color: COLORS.wait },
      generate: { label: tr('模型生成'), color: COLORS.generate },
      tool: { label: tr('工具执行'), color: COLORS.tool },
      other: { label: tr('其他开销'), color: COLORS.other }
    }),
    [tr]
  )
  const seriesConfig = useMemo(
    () => ({ tokens: { label: 'Token', color: COLORS.token }, cost: { label: tr('费用'), color: COLORS.cost } }),
    [tr]
  )
  const heatLabels = useMemo(() => calendarLabels(ctx.i18n.language === 'en' ? 'en' : 'zh'), [ctx.i18n.language])

  const filteredConversations = useMemo(() => {
    const rows = data?.conversations ?? []
    const q = search.trim().toLowerCase()
    const filtered = rows.filter((row) => {
      if (archivedFilter === 'active' && row.archived) return false
      if (archivedFilter === 'archived' && !row.archived) return false
      if (workspaceFilter !== 'all' && row.workspaceId !== workspaceFilter) return false
      if (selectedDay) {
        const startKey = dateInputValue(row.createdAt)
        const endKey = dateInputValue(row.updatedAt)
        if (selectedDay < startKey || selectedDay > endKey) return false
      }
      if (q) {
        const hay = `${row.title} ${row.workspaceName} ${row.workspacePath} ${row.modelId ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    filtered.sort((a, b) => {
      if (sortBy === 'tokens') return b.totalTokens - a.totalTokens
      if (sortBy === 'context') return (b.currentContextTokens ?? -1) - (a.currentContextTokens ?? -1)
      return b.updatedAt - a.updatedAt
    })
    return filtered
  }, [data?.conversations, archivedFilter, workspaceFilter, selectedDay, search, sortBy])

  const heatData: Activity[] = useMemo(() => {
    const days = data?.heatmap.days ?? []
    const valueOf = (d: { sessions: number; tokens: number }) => (heatMode === 'sessions' ? d.sessions : d.tokens)
    const maxValue = days.reduce((m, d) => Math.max(m, valueOf(d)), 0)
    return days.map((d) => {
      const count = valueOf(d)
      const level = count === 0 ? 0 : Math.max(1, Math.min(4, Math.ceil((count / Math.max(1, maxValue)) * 4)))
      return { date: d.date, count, level }
    })
  }, [data?.heatmap.days, heatMode])

  const heatTheme = useMemo(
    () => ({
      light: ['#e5e7eb', '#bfdbfe', '#60a5fa', '#3b82f6', '#1d4ed8'],
      dark: ['#2b2b2b', '#1e3a5f', '#1d4ed8', '#2563eb', '#3b82f6']
    }),
    []
  )

  const workspaceOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of data?.projects ?? []) map.set(p.workspaceId, p.name)
    if (workspaceFilter !== 'all' && !map.has(workspaceFilter)) {
      const hit = data?.conversations.find((c) => c.workspaceId === workspaceFilter)
      if (hit) map.set(hit.workspaceId, hit.workspaceName)
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }))
  }, [data, workspaceFilter])

  const selectedWorkspaceName = workspaceFilter === 'all'
    ? null
    : workspaceOptions.find((w) => w.id === workspaceFilter)?.name ?? workspaceFilter

  const projectTokenSum = (data?.projects ?? []).reduce((sum, p) => sum + p.tokens, 0)
  const hasPricedSeries = (data?.series ?? []).some((p) => p.hasPriced)

  const kpiCards = [
    { label: tr('全部会话'), value: kpis ? formatCompact(kpis.conversations) : '—', sub: kpis ? tr('其中已归档 {n} 个', { n: kpis.archivedConversations }) : '—' },
    { label: tr('Token 消耗'), value: kpis ? formatCompact(kpis.totalTokens) : '—', sub: kpis ? `${tr('轮次')} ${kpis.turns}` : '—' },
    { label: tr('预估费用'), value: kpis ? formatCost(kpis.cost, currency) : '—', sub: kpis ? tr('已计价 {a}/{b} 个会话', { a: kpis.pricedConversations, b: kpis.usageConversations }) : '—' },
    {
      label: tr('缓存命中'),
      value: kpis?.cacheHitRate !== null && kpis?.cacheHitRate !== undefined ? `${(kpis.cacheHitRate * 100).toFixed(1)}%` : '—',
      sub: kpis ? tr('含 {n} 个会话', { n: kpis.cachedConversations }) : '—'
    },
    { label: tr('工具调用'), value: kpis ? formatCompact(kpis.toolCalls) : '—', sub: `${tr('工具执行')} ${kpis ? formatDuration(kpis.toolDurationMs ?? undefined) : '—'}` },
    { label: tr('活跃时长'), value: kpis ? formatDuration(kpis.activeDurationMs) : '—', sub: `${tr('模型调用')} ${kpis ? kpis.modelCalls : 0}` }
  ]

  return (
    <TooltipProvider delayDuration={300}>
      <div className="h-full overflow-y-auto bg-background">
        <div className="mx-auto max-w-[1600px] space-y-3 p-4">
          {/* 顶栏 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold text-foreground">{tr('上下文洞察')}</h1>
              <Badge variant="secondary" className="h-7 gap-1.5 px-2.5 font-normal text-muted-foreground">
                {tr('已记录 {n} 轮追踪', { n: data?.trace.capturedTurns ?? 0 })}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Popover open={dateOpen} onOpenChange={setDateOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 gap-2 font-normal">
                    <CalendarIcon className="size-3.5 text-muted-foreground" />
                    <span>{rangeLabel}</span>
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-auto p-3">
                  <div className="space-y-3">
                    <Calendar
                      mode="range"
                      numberOfMonths={2}
                      selected={{ from: new Date(range.since), to: new Date(range.until - 1) }}
                      onSelect={(selected) => {
                        if (!selected?.from) return
                        const to = selected.to ?? selected.from
                        setPreset('custom')
                        setRange({
                          since: startOfDay(selected.from.getTime()),
                          until: startOfDay(to.getTime()) + 86_400_000
                        })
                      }}
                    />
                    <div className="flex items-center justify-end gap-2">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setDateOpen(false)}>{tr('完成')}</Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
              <SegmentedToggle<'today' | '7d' | '30d' | 'custom'>
                value={preset}
                onChange={(next) => {
                  if (next === 'today' || next === '7d' || next === '30d') applyPreset(next)
                }}
                options={[
                  { value: 'today', label: tr('今天') },
                  { value: '7d', label: tr('近 7 天') },
                  { value: '30d', label: tr('近 30 天') }
                ]}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8"
                      disabled={loading}
                      onClick={() => setRefreshTick((n) => n + 1)}
                    >
                      <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{tr('刷新数据')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-8"
                      aria-label={tr('插件设置')}
                      onClick={() => openPluginSettings()}
                    >
                      <Settings2 className="size-3.5" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{tr('插件设置')}</TooltipContent>
              </Tooltip>
            </div>
          </div>

          {error ? (
            <Card className="border-destructive/50 py-3">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 text-sm text-destructive">
                <span>{error}</span>
                <Button size="sm" variant="outline" onClick={() => setRefreshTick((n) => n + 1)}>{tr('重试')}</Button>
              </CardContent>
            </Card>
          ) : null}

          {/* KPI + 范围用量 */}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {kpiCards.map((card, index) => (
                <Card key={card.label} className="gap-1.5 rounded-lg py-3.5 shadow-none">
                  <CardContent className="flex flex-col items-center px-3 text-center">
                    <span className="flex items-center gap-1 text-xs font-medium text-foreground">
                      {card.label}
                      {index === 2 ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button type="button" onClick={() => openPluginSettings()} className="text-muted-foreground hover:text-foreground">
                              <Settings2 className="size-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>{tr('在插件设置里配置模型单价后估算费用')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                    </span>
                    <span className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">{card.value}</span>
                    <span className="text-xs text-muted-foreground">{card.sub}</span>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card className="min-w-0 gap-3 rounded-lg py-3.5 shadow-none">
              <CardHeader className="px-4">
                <CardTitle className="flex w-full flex-wrap items-center justify-between gap-2 text-sm font-medium">
                  <span className="flex items-center gap-2 text-foreground">
                    <Database className="size-4 text-muted-foreground" />{tr('范围用量')}
                  </span>
                  <span className="flex items-center gap-3 text-xs font-normal text-muted-foreground">
                    <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[2px]" style={{ backgroundColor: COLORS.token }} />Token</span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2.5 rounded-[2px]" style={{ backgroundColor: COLORS.cost }} />
                      {tr('费用（仅含计价映射的模型）')}
                    </span>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4">
                {!kpis || kpis.totalTokens === 0 ? (
                  <div className="flex h-[218px] flex-col items-center justify-center gap-3 px-6 text-center">
                    <p className="text-sm text-muted-foreground">{tr('所选范围暂无用量 — 会话产生模型请求后，这里会显示 Token 与费用')}</p>
                    {kpis && kpis.usageConversations > 0 && kpis.cost === null ? (
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openPluginSettings()}>
                        {tr('配置模型单价')}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <ChartContainer config={seriesConfig} className="h-[218px] w-full aspect-auto">
                    <ComposedChart data={data?.series ?? []} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.6} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} minTickGap={20} stroke="var(--muted-foreground)" />
                      <YAxis yAxisId="tokens" tickLine={false} axisLine={false} fontSize={11} width={48} tickFormatter={(v: number) => formatCompact(v)} stroke="var(--muted-foreground)" />
                      {hasPricedSeries ? (
                        <YAxis yAxisId="cost" orientation="right" tickLine={false} axisLine={false} fontSize={11} width={44} tickFormatter={(v: number) => Number(v.toFixed(2)).toString()} stroke="var(--muted-foreground)" />
                      ) : null}
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            formatter={(value, name) => {
                              if (name === 'cost') return <span>{formatCost(Number(value), currency)}</span>
                              return <span>{Number(value).toLocaleString()} Token</span>
                            }}
                          />
                        }
                      />
                      <Bar yAxisId="tokens" dataKey="tokens" name="tokens" fill={COLORS.token} radius={[3, 3, 0, 0]} maxBarSize={28} />
                      {hasPricedSeries ? (
                        <Line yAxisId="cost" type="monotone" dataKey="cost" name="cost" stroke={COLORS.cost} strokeWidth={2} dot={false} />
                      ) : null}
                    </ComposedChart>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 活跃度 / Token 统计 / 耗时统计：同一行，按宽度自动排 1–3 列 */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] items-stretch gap-3">
            <Card className="min-w-0 gap-3 rounded-lg py-4 shadow-none">
              <CardHeader className="px-4">
                <CardTitle className="flex w-full flex-wrap items-center justify-between gap-2 text-sm font-medium">
                  <span className="flex items-center gap-2 text-foreground">
                    <Clock className="size-4 text-muted-foreground" />{tr('活跃度')}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs font-normal text-muted-foreground">
                      {selectedDay ? tr('已按日期筛选：{date}', { date: selectedDay }) : tr('按日期筛选')}
                    </span>
                    {selectedDay ? (
                      <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => setSelectedDay(null)}>
                        <X className="size-3" />
                      </Button>
                    ) : null}
                    <SegmentedToggle
                      value={heatMode}
                      onChange={setHeatMode}
                      options={[
                        { value: 'sessions', label: tr('会话') },
                        { value: 'tokens', label: tr('Token 消耗') }
                      ]}
                    />
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto px-4 pb-2">
                {heatData.length > 0 ? (
                  <div className="min-w-[340px] py-1 text-muted-foreground">
                    <ActivityCalendar
                      data={heatData}
                      colorScheme={dark ? 'dark' : 'light'}
                      theme={heatTheme}
                      weekStart={1}
                      blockSize={15}
                      blockMargin={5}
                      blockRadius={3}
                      fontSize={11}
                      maxLevel={4}
                      showWeekdayLabels={['mon', 'wed', 'fri']}
                      showTotalCount={false}
                      labels={{
                        months: heatLabels.months,
                        weekdays: heatLabels.weekdays,
                        legend: { less: tr('少'), more: tr('多') },
                        totalCount: ''
                      }}
                      tooltips={{
                        activity: {
                          text: (a) =>
                            `${a.date} · ${a.count.toLocaleString()} ${heatMode === 'sessions' ? tr('个会话') : 'Token'}`
                        }
                      }}
                      renderBlock={(block, activity) =>
                        React.cloneElement(block, {
                          style: { ...block.props.style, cursor: 'pointer', outline: selectedDay === activity.date ? '2px solid var(--primary)' : undefined },
                          onClick: () => setSelectedDay((prev) => (prev === activity.date ? null : activity.date))
                        })
                      }
                    />
                  </div>
                ) : (
                  <div className="h-44" />
                )}
              </CardContent>
            </Card>
            <DonutPanel
              icon={<Database className="size-4 text-muted-foreground" />}
              title={tr('Token 统计')}
              rightLabel={tr('范围内')}
              slices={[
                { key: 'freshInput', label: tr('输入（未命中缓存）'), value: data?.tokens.freshInput ?? 0, display: formatCompact(data?.tokens.freshInput ?? 0), color: COLORS.freshInput },
                { key: 'cached', label: tr('缓存命中'), value: data?.tokens.cached ?? 0, display: formatCompact(data?.tokens.cached ?? 0), color: COLORS.cached },
                { key: 'output', label: tr('输出'), value: data?.tokens.output ?? 0, display: formatCompact(data?.tokens.output ?? 0), color: COLORS.output }
              ]}
              totalLabel={formatCompact((data?.tokens.freshInput ?? 0) + (data?.tokens.cached ?? 0) + (data?.tokens.output ?? 0))}
              centerName="Token"
              emptyText={tr('统计范围内暂无计费 Token 用量')}
              config={tokenConfig}
            />
            <DonutPanel
              icon={<Clock className="size-4 text-muted-foreground" />}
              title={tr('耗时统计')}
              rightLabel={data?.timing.tracedTurns ? tr('范围内 · 追踪 {n} 轮', { n: data.timing.tracedTurns }) : tr('范围内')}
              slices={[
                { key: 'wait', label: tr('模型等待'), value: data?.timing.waitMs ?? 0, display: formatDuration(data?.timing.waitMs), color: COLORS.wait },
                { key: 'generate', label: tr('模型生成'), value: data?.timing.generateMs ?? 0, display: formatDuration(data?.timing.generateMs), color: COLORS.generate },
                { key: 'tool', label: tr('工具执行'), value: data?.timing.toolMs ?? 0, display: formatDuration(data?.timing.toolMs), color: COLORS.tool },
                { key: 'other', label: tr('其他开销'), value: data?.timing.otherMs ?? 0, display: formatDuration(data?.timing.otherMs), color: COLORS.other }
              ]}
              totalLabel={formatDuration(data?.timing.totalMs)}
              centerName={tr('活跃时长')}
              twoColumns
              config={timingConfig}
            />
          </div>

          {/* 项目分布 + 会话 */}
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(260px,1fr)_minmax(0,3fr)]">
            <Card className="min-w-0 gap-3 rounded-lg py-4 shadow-none">
              <CardHeader className="px-4">
                <CardTitle className="flex w-full flex-wrap items-center justify-between gap-2 text-sm font-medium">
                  <span className="flex items-center gap-2 text-foreground">
                    <Folder className="size-4 text-muted-foreground" />{tr('项目分布')}
                  </span>
                  <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
                    <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => setWorkspaceFilter('all')}>
                      {tr('全部时间')}
                    </Button>
                    <span>{(data?.projects.length ?? 0)} {tr('个项目')} · {formatCompact(projectTokenSum)}</span>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4">
                {(data?.projects.length ?? 0) === 0 ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">{tr('范围内暂无项目用量')}</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {data!.projects.map((project) => {
                      const active = workspaceFilter === project.workspaceId
                      return (
                        <button
                          key={project.workspaceId}
                          type="button"
                          onClick={() => setWorkspaceFilter((prev) => (prev === project.workspaceId ? 'all' : project.workspaceId))}
                          title={project.path}
                          className={cn(
                            'flex max-w-full items-center gap-1 rounded-md px-2 py-1.5 text-xs transition-colors',
                            active ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground hover:bg-accent'
                          )}
                        >
                          <span className="max-w-28 truncate font-medium">{project.name}×{project.conversations}</span>
                          <span className={cn('shrink-0', active ? 'text-primary-foreground' : 'text-muted-foreground')}>
                            · {formatCompact(project.tokens)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  {tr('会话')}
                  <Badge variant="secondary" className="h-5 px-1.5 text-xs font-normal">{filteredConversations.length}</Badge>
                </span>
                <div className="relative min-w-[180px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    variant="muted"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={tr('搜索标题 / 目录 / 模型…')}
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <Select value={workspaceFilter} onValueChange={setWorkspaceFilter}>
                  <SelectTrigger variant="muted" className="h-8 max-w-52 text-xs" size="sm">
                    <SelectValue>
                      {(value: unknown) => {
                        const id = typeof value === 'string' ? value : 'all'
                        return id === 'all' ? tr('全部项目') : (workspaceOptions.find((w) => w.id === id)?.name ?? id)
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tr('全部项目')}</SelectItem>
                    {workspaceOptions.map((w) => (
                      <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={archivedFilter} onValueChange={(v) => setArchivedFilter(v as 'all' | 'active' | 'archived')}>
                  <SelectTrigger variant="muted" className="h-8 text-xs" size="sm">
                    <SelectValue>
                      {(value: unknown) =>
                        value === 'active'
                          ? tr('仅未归档会话')
                          : value === 'archived'
                            ? tr('仅已归档会话')
                            : tr('全部会话（显示已归档）')
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tr('全部会话（显示已归档）')}</SelectItem>
                    <SelectItem value="active">{tr('仅未归档会话')}</SelectItem>
                    <SelectItem value="archived">{tr('仅已归档会话')}</SelectItem>
                  </SelectContent>
                </Select>
                <SegmentedToggle
                  value={sortBy}
                  onChange={setSortBy}
                  options={[
                    { value: 'updated', label: tr('最近更新') },
                    { value: 'tokens', label: tr('Token 总用量') },
                    { value: 'context', label: tr('当前上下文') }
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <Badge variant="secondary" className="h-6 gap-1.5 px-2.5 font-normal">
                    {tr('全部')} {filteredConversations.length}
                  </Badge>
                  {selectedWorkspaceName ? (
                    <Badge variant="outline" className="h-6 cursor-pointer gap-1 font-normal" onClick={() => setWorkspaceFilter('all')}>
                      {tr('项目：{name}', { name: selectedWorkspaceName })}<X className="size-3" />
                    </Badge>
                  ) : null}
                  {selectedDay ? (
                    <Badge variant="outline" className="h-6 cursor-pointer gap-1 font-normal" onClick={() => setSelectedDay(null)}>
                      {selectedDay}<X className="size-3" />
                    </Badge>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-muted-foreground" onClick={() => setTraceOpen(true)}>
                    <ActivityIcon className="size-3.5" />{tr('会话追踪')}
                  </Button>
                  <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs text-muted-foreground" onClick={() => setClearOpen(true)}>
                    <Trash2 className="size-3.5" />{tr('清理追踪')}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                {filteredConversations.map((row: ConversationInsightRow) => {
                  const pct = row.contextWindow && row.currentContextTokens !== undefined
                    ? Math.min(100, Math.round((row.currentContextTokens / row.contextWindow) * 100))
                    : null
                  return (
                    <div
                      key={row.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setDetailConvId(row.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter') setDetailConvId(row.id) }}
                      className="group cursor-pointer rounded-lg border border-border/60 bg-card px-3 py-2.5 transition-colors hover:bg-accent/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium text-foreground">{row.title}</span>
                            {row.archived ? <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-normal">{tr('已归档')}</Badge> : null}
                            {row.modelId ? <span className="truncate text-[11px] text-muted-foreground">{row.modelId}</span> : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                            <span className="truncate">{row.workspaceName}</span>
                            <span>{relativeTime(row.updatedAt, tr)}</span>
                            <span>{tr('轮次')} {row.turns}</span>
                            {row.currentContextTokens !== undefined ? (
                              <span>{tr('当前上下文')} {formatCompact(row.currentContextTokens)}{pct !== null ? ` (${pct}%)` : ''}</span>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <div className="text-right">
                            <div className="text-xs font-medium text-foreground">{formatCompact(row.totalTokens)} Token</div>
                            <div className="text-[11px] text-muted-foreground">
                              {formatCost(row.cost, currency)}{row.durationMs > 0 ? ` · ${formatDuration(row.durationMs)}` : ''}
                            </div>
                          </div>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="size-8"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    openConversation(row.id, row.workspaceId)
                                  }}
                                >
                                  <MessageSquare className="size-4" />
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{tr('打开会话')}</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    </div>
                  )
                })}
                {loading && !data ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">{tr('正在加载…')}</p>
                ) : null}
                {data && filteredConversations.length === 0 ? (
                  <Card className="py-10 shadow-none">
                    <p className="text-center text-sm text-muted-foreground">{tr('没有符合筛选条件的会话')}</p>
                  </Card>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <TraceInspectorDialog open={traceOpen} onOpenChange={setTraceOpen} rpc={rpc} saveFile={saveFile} tr={tr} />
        <ConversationDetailDialog
          conversationId={detailConvId}
          onClose={() => setDetailConvId(null)}
          rpc={rpc}
          saveFile={saveFile}
          openConversation={openConversation}
          tr={tr}
        />

        <Dialog open={clearOpen} onOpenChange={setClearOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{tr('清理追踪')}</DialogTitle>
              <DialogDescription>{tr('只删除诊断追踪记录，不删除会话聊天历史。运行中的会话会继续产生新记录。')}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setClearOpen(false)}>{tr('取消')}</Button>
              <Button
                variant="destructive"
                disabled={clearBusy}
                onClick={async () => {
                  setClearBusy(true)
                  try {
                    await rpc('clear', { confirm: true })
                    setClearOpen(false)
                    notify.success(tr('已清理追踪记录'))
                    setRefreshTick((n) => n + 1)
                  } catch (err) {
                    notify.error(err instanceof Error ? err.message : String(err))
                  } finally {
                    setClearBusy(false)
                  }
                }}
              >
                {tr('确认清理')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  if (surfaceId === 'main') {
    return <ContextInsightPage key={`${surfaceId}`} {...ctx} />
  }
  return null
}
