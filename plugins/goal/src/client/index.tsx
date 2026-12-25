/** Goal 插件前端半：对话输入框上方的目标任务卡片（通过插件 RPC 查询 / 控制）。 */
import { useEffect, useState } from 'react'
import { Button } from '@fizz/ui/button'

interface GoalReport {
  summary: string
  plan: string[]
  criteria: { text: string; done: boolean; evidence: string }[]
  next: string
  blocker: string
  decision: 'continue' | 'waiting' | 'complete'
}
interface GoalTaskView {
  id: string
  conversationId: string
  title: string
  status: 'running' | 'paused' | 'waiting' | 'completed' | 'stopped' | 'failed'
  reason?: string
  data?: { report?: GoalReport }
  limits: { maxRounds: number; maxDurationMs: number; maxTokens: number }
  rounds: number
  tokens: number
  elapsedMs: number
}
interface RenderCtx {
  conversationId?: string
  workspaceId?: string
  params?: Record<string, string | number | boolean>
  rpc: <T = unknown>(
    method: string,
    payload?: unknown,
    options?: { workspaceId?: string }
  ) => Promise<T>
  subscribe: (event: string, handler: (data: unknown) => void) => () => void
  confirm?: (options: {
    title: string
    description?: unknown
    confirmLabel?: string
    destructive?: boolean
  }) => Promise<boolean>
  i18n: { language?: 'zh' | 'en'; t: (key: string, vars?: Record<string, string | number>) => string }
}

import { messages } from '../locales'

export { messages }

function goalProgressView(data: unknown): { summary: string; plan?: string[]; criteria: { text: string; done: boolean }[] } | null {
  if (!data || typeof data !== 'object' || !('report' in data)) return null
  const report = (data as { report?: unknown }).report
  if (!report || typeof report !== 'object') return null
  const summary = 'summary' in report && typeof report.summary === 'string' ? report.summary : ''
  const plan = 'plan' in report && Array.isArray(report.plan)
    ? report.plan.filter((item: unknown): item is string => typeof item === 'string').slice(0, 20)
    : []
  const criteria = 'criteria' in report && Array.isArray(report.criteria)
    ? report.criteria.flatMap((item: unknown) =>
        item && typeof item === 'object' && 'text' in item && typeof item.text === 'string' && 'done' in item && typeof item.done === 'boolean'
          ? [{ text: item.text, done: item.done }]
          : []
      ).slice(0, 30)
    : []
  return { summary, ...(plan.length > 0 ? { plan } : {}), criteria }
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 2)}M`
  if (count >= 10_000) return `${Math.round(count / 1_000)}K`
  return count.toLocaleString()
}

function localizedReason(reason: string, language: 'zh' | 'en'): string {
  const parts = reason.split(' / ')
  if (parts.length !== 2) return reason
  const [zh, en] = parts
  if (!/[\u4e00-\u9fff]/.test(zh) || /[\u4e00-\u9fff]/.test(en)) return reason
  return language === 'en' ? en : zh
}

const STATUS_COLORS: Record<GoalTaskView['status'], { bg: string; color: string }> = {
  running: { bg: 'color-mix(in srgb, var(--primary) 10%, transparent)', color: 'var(--primary)' },
  paused: { bg: 'rgba(245, 158, 11, 0.15)', color: '#b45309' },
  waiting: { bg: 'rgba(245, 158, 11, 0.15)', color: '#b45309' },
  completed: { bg: 'rgba(16, 185, 129, 0.15)', color: '#047857' },
  stopped: { bg: 'var(--muted)', color: 'var(--muted-foreground)' },
  failed: { bg: 'rgba(239, 68, 68, 0.1)', color: 'var(--destructive)' }
}

function GoalTaskCard({ ctx }: { ctx: RenderCtx }) {
  const tr = ctx.i18n.t
  const conversationId = ctx.conversationId ??
    (typeof ctx.params?.conversationId === 'string' ? ctx.params.conversationId : undefined)
  const workspaceId = ctx.workspaceId ??
    (typeof ctx.params?.workspaceId === 'string' ? ctx.params.workspaceId : undefined)
  const [task, setTask] = useState<GoalTaskView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!conversationId) {
      setTask(null)
      return
    }
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let refreshing = false
    let pending = false
    const refresh = async () => {
      if (disposed || refreshing) {
        if (refreshing) pending = true
        return
      }
      refreshing = true
      let running = false
      try {
        const next = await ctx.rpc<GoalTaskView | null>('get', { conversationId },
          workspaceId ? { workspaceId } : undefined)
        if (!disposed) {
          setTask(next)
          running = next?.status === 'running'
        }
      } catch {
        // 临时断线保留最后检查点
      } finally {
        refreshing = false
        if (!disposed && pending) {
          pending = false
          void refresh()
        } else if (!disposed) {
          timer = setTimeout(refresh, running ? 4000 : 30000)
        }
      }
    }
    const unsubscribe = ctx.subscribe('task', (data) => {
      if (data && typeof data === 'object' && 'conversationId' in data &&
        (data as { conversationId?: unknown }).conversationId === conversationId) {
        void refresh()
      }
    })
    void refresh()
    return () => {
      disposed = true
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [ctx, conversationId, workspaceId])

  if (!task) return null
  const progress = goalProgressView(task.data)
  const language = ctx.i18n.language === 'en' ? 'en' : 'zh'
  const labels: Record<GoalTaskView['status'], string> = {
    running: tr('status.running'),
    paused: tr('status.paused'),
    waiting: tr('status.waiting'),
    completed: tr('status.completed'),
    stopped: tr('status.stopped'),
    failed: tr('status.failed')
  }
  const control = async (action: 'pause' | 'resume' | 'stop') => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (action === 'resume') {
        const ok = ctx.confirm
          ? await ctx.confirm({
              title: tr('confirm.resumeTitle'),
              description: tr('confirm.resumeDescription'),
              confirmLabel: tr('confirm.resumeLabel')
            })
          : true
        if (!ok) return
      }
      const next = await ctx.rpc<GoalTaskView>('control', {
        conversationId: task.conversationId,
        id: task.id,
        action,
        ...(action === 'resume' ? { authorized: true } : {})
      }, workspaceId ? { workspaceId } : undefined)
      setTask(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const doneCount = progress ? progress.criteria.filter(item => item.done).length : 0
  const criteriaCount = progress?.criteria.length ?? 0
  const elapsedMin = Math.floor(task.elapsedMs / 60000)
  const limitMin = Math.floor(task.limits.maxDurationMs / 60000)
  const reason = task.reason ? localizedReason(task.reason, language) : ''
  const tone = STATUS_COLORS[task.status]
  const muted = { color: 'var(--muted-foreground)' }
  const controlStyle = {
    height: 24,
    padding: '0 6px',
    fontSize: 12,
    color: 'var(--muted-foreground)',
    background: 'transparent'
  } as const
  return (
    <section style={{
      display: 'flex', flexDirection: 'column', gap: 8,
      borderBottom: '1px solid var(--border)',
      background: 'color-mix(in srgb, var(--muted) 30%, transparent)',
      padding: '10px 12px', fontSize: 12
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ display: 'flex', minWidth: 0, flex: 1, alignItems: 'center', gap: 6 }}>
          <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 500, ...muted }}>{tr('card.title')}</span>
          <span style={{ color: 'var(--border)' }}>/</span>
          <h2 style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0, fontWeight: 500, color: 'var(--foreground)' }}
            title={task.title}>{task.title}</h2>
        </div>
        <span style={{
          flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 4,
          borderRadius: 999, padding: '1px 8px', fontSize: 11, fontWeight: 500,
          background: tone.bg, color: tone.color
        }}>{labels[task.status]}</span>
        {!['completed', 'stopped'].includes(task.status) && (
          <div style={{ display: 'flex', flexShrink: 0, alignItems: 'center', gap: 2 }}>
            {task.status === 'running' ? (
              <Button type="button" size="sm" variant="ghost" disabled={busy} style={controlStyle}
                onClick={() => void control('pause')}>{tr('action.pause')}</Button>
            ) : (
              <Button type="button" size="sm" variant="ghost" disabled={busy} style={controlStyle}
                onClick={() => void control('resume')}>{tr('action.resume')}</Button>
            )}
            <Button type="button" size="sm" variant="ghost" disabled={busy} style={controlStyle}
              onClick={() => void control('stop')}>{tr('action.stop')}</Button>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', ...muted }}>
        <span>{task.rounds} / {task.limits.maxRounds} {tr('stats.rounds')}</span>
        <span>{formatTokens(task.tokens)} tokens / {formatTokens(task.limits.maxTokens)}</span>
        <span>{elapsedMin}/{limitMin} min</span>
        {criteriaCount > 0 && (
          <span>{tr('stats.criteria')} {doneCount}/{criteriaCount}</span>
        )}
      </div>
      {progress && progress.criteria.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, ...muted }}>
          {progress.criteria.map(item => (
            <div key={item.text} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {item.done ? '[x] ' : '[ ] '}{item.text}
            </div>
          ))}
        </div>
      )}
      {reason && <div style={{ ...muted, overflowWrap: 'anywhere' }}>{reason}</div>}
      {error && <div style={{ color: 'var(--destructive)', overflowWrap: 'anywhere' }}>{error}</div>}
    </section>
  )
}

export function render(surfaceId: string, ctx: RenderCtx) {
  if (surfaceId !== 'task-card') return null
  return <GoalTaskCard ctx={ctx} />
}
