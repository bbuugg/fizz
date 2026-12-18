/** 低频持久视图，不把 token 流放进 live region。即使插件已移除仍能从宿主停止任务。 */
import { useEffect, useState } from 'react'
import { ChevronRight, Circle, CircleCheck, Clock3, Coins, Flag, Info, Pause, Play, Repeat2, Square } from 'lucide-react'
import { getLanguage } from '@fizz/i18n'
import type { PluginConversationTask, PluginTaskStatus } from '@fizz/contracts'
import { Button } from '@fizz/ui/button'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { subscribeServerEvent } from '@fizz/agent-kit/shared/lib/state-ws'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 插件数据不是宿主领域契约：渲染前只挑可展示的字段，升级或异常检查点不能打崩聊天。 */
export function goalProgressView(data: unknown): { summary: string; criteria: { text: string; done: boolean }[] } | null {
  if (!data || typeof data !== 'object' || !('report' in data)) return null
  const report = data.report
  if (!report || typeof report !== 'object') return null
  const summary = 'summary' in report && typeof report.summary === 'string' ? report.summary : ''
  const criteria = 'criteria' in report && Array.isArray(report.criteria) ? report.criteria.flatMap((item: unknown) =>
    item && typeof item === 'object' && 'text' in item && typeof item.text === 'string' && 'done' in item && typeof item.done === 'boolean'
      ? [{ text: item.text, done: item.done }] : []).slice(0, 30) : []
  return { summary, criteria }
}

/** 状态徽章的色档：淡底 + 同色系文字，`before` 小圆点跟文字同色（纯字符串字面量，Tailwind 才认）。 */
const STATUS_TONES: Record<PluginTaskStatus, string> = {
  running: 'bg-primary/10 text-primary',
  paused: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  waiting: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  completed: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  stopped: 'bg-muted text-muted-foreground',
  failed: 'bg-destructive/10 text-destructive',
}

/** token 数量紧凑显示（完整数字放 title）：3,508,587 → 3.51M */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count >= 10_000_000 ? 0 : 2)}M`
  if (count >= 10_000) return `${Math.round(count / 1_000)}K`
  return count.toLocaleString()
}

/** 服务端的 reason 是中英双写（「用户已停止 / Stopped by user」）：按当前界面语言只取一半。 */
export function localizedReason(reason: string, language: 'zh' | 'en'): string {
  const parts = reason.split(' / ')
  if (parts.length !== 2) return reason
  const [zh, en] = parts
  if (!/[\u4e00-\u9fff]/.test(zh) || /[\u4e00-\u9fff]/.test(en)) return reason
  return language === 'en' ? en : zh
}

const controlClass = 'h-6 gap-1 px-1.5 text-xs text-muted-foreground hover:text-foreground'

export function GoalTaskCard({ app }: { app: AgentApp }) {
  const t = useT()
  const confirm = useConfirm()
  const { api, activeConversationId: conversationId } = app
  const [view, setView] = useState<{ conversationId: string; task: PluginConversationTask } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!api || !conversationId) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    let refreshing = false
    let pending = false
    const refresh = async () => {
      if (disposed) return
      if (refreshing) { pending = true; return }
      clearTimeout(timer)
      refreshing = true
      let running = false
      try {
        const tasks = await api.listPluginTasks(conversationId)
        const task = tasks.filter(task => task.pluginId === 'goal').at(-1)
        running = task?.status === 'running'
        if (!disposed) setView(task ? { conversationId, task } : null)
      } catch { /* 临时断线保留最后检查点；控制失败会显示错误。 */ }
      finally {
        refreshing = false
        if (!disposed && pending) { pending = false; void refresh() }
        // 普通聊天和已结束目标不常驻轮询；启动 / 收尾由现有服务端事件唤醒。
        else if (!disposed && running) timer = setTimeout(refresh, 4000)
      }
    }
    const unsubscribe = subscribeServerEvent(event => {
      if (event.type === 'backgroundTasks:changed' ||
        ((event.type === 'conversation:started' || event.type === 'conversation:finished') && event.conversationId === conversationId)) void refresh()
    })
    void refresh()
    return () => { disposed = true; unsubscribe(); clearTimeout(timer) }
  }, [api, conversationId])
  const task = view?.conversationId === conversationId ? view.task : null
  if (!task) return null
  const progress = goalProgressView(task.data)
  const labels = { running: t('执行中'), paused: t('已暂停'), waiting: t('等待补充信息'), completed: t('已完成'), stopped: t('已停止'), failed: t('执行失败') }
  const control = async (action: 'pause' | 'resume' | 'stop') => {
    if (!api || !conversationId || busy) return
    setBusy(true)
    setError('')
    try {
      if (action === 'resume' && !await confirm({ title: t('恢复目标长任务？'), description: t('将沿用现有检查点和剩余预算，在完全访问权限下继续执行。'), confirmLabel: t('授权并恢复') })) return
      const next = await api.controlPluginTask(conversationId, { id: task.id, action, authorized: action === 'resume' })
      setView({ conversationId, task: next })
    } catch (error) { setError(error instanceof Error ? error.message : String(error)) }
    finally { setBusy(false) }
  }
  const doneCount = progress ? progress.criteria.filter(item => item.done).length : 0
  const criteriaCount = progress?.criteria.length ?? 0
  const elapsedMin = Math.floor(task.elapsedMs / 60000)
  const limitMin = Math.floor(task.limits.maxDurationMs / 60000)
  const reason = task.reason ? localizedReason(task.reason, getLanguage()) : ''
  return <section className="flex flex-col gap-2 border-b border-border/60 bg-muted/30 px-3 py-2.5 text-xs">
    <div className="flex items-center gap-2">
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
        <Flag className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="shrink-0 text-[11px] font-medium text-muted-foreground">{t('目标长任务')}</span>
        <span aria-hidden="true" className="shrink-0 text-border">/</span>
        <h2 className="min-w-0 flex-1 truncate font-medium text-foreground" title={task.title}>{task.title}</h2>
      </div>
      <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium before:size-1.5 before:shrink-0 before:rounded-full before:bg-current', STATUS_TONES[task.status])}>
        {labels[task.status]}
      </span>
      {!['completed', 'stopped'].includes(task.status) && <div className="flex shrink-0 items-center gap-0.5">
        {task.status === 'running'
          ? <Button type="button" size="sm" variant="ghost" className={controlClass} disabled={busy} onClick={() => void control('pause')}>
            <Pause aria-hidden="true" className="size-3" />{t('暂停')}
          </Button>
          : <Button type="button" size="sm" variant="ghost" className={controlClass} disabled={busy} onClick={() => void control('resume')}>
            <Play aria-hidden="true" className="size-3" />{t('恢复')}
          </Button>}
        <Button type="button" size="sm" variant="ghost" className={cn(controlClass, 'hover:text-destructive')} disabled={busy} onClick={() => void control('stop')}>
          <Square aria-hidden="true" className="size-3" />{t('停止')}
        </Button>
      </div>}
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-9 text-muted-foreground">
      <span className="inline-flex items-center gap-1 tabular-nums">
        <Repeat2 aria-hidden="true" className="size-3 shrink-0" />
        {t('轮数')} {task.rounds}/{task.limits.maxRounds}
      </span>
      <span className="inline-flex items-center gap-1 tabular-nums" title={`${task.tokens.toLocaleString()} tokens`}>
        <Coins aria-hidden="true" className="size-3 shrink-0" />
        {formatTokens(task.tokens)} tokens
      </span>
      <span className="inline-flex items-center gap-1 tabular-nums">
        <Clock3 aria-hidden="true" className="size-3 shrink-0" />
        {t('{elapsed}/{total} 分钟', { elapsed: elapsedMin, total: limitMin })}
      </span>
    </div>
    {progress && <details className="group pl-9">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-3 shrink-0 transition-transform group-open:rotate-90" />
        {t('验收进度')}
        <span className="tabular-nums text-foreground">{doneCount}/{criteriaCount}</span>
        {criteriaCount > 0 && <span aria-hidden="true" className="h-1 w-16 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${Math.round((doneCount / criteriaCount) * 100)}%` }} />
        </span>}
      </summary>
      <div className="mt-1.5 space-y-1.5 rounded-lg border border-border/60 bg-background/60 p-2">
        {progress.summary && <p className="break-words text-muted-foreground">{progress.summary}</p>}
        {criteriaCount > 0 && <ul className="space-y-1">
          {progress.criteria.map((item, index) => <li key={index} className="flex items-start gap-1.5">
            {item.done
              ? <CircleCheck aria-hidden="true" className="mt-px size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              : <Circle aria-hidden="true" className="mt-px size-3.5 shrink-0 text-muted-foreground" />}
            <span className={cn('min-w-0 break-words', item.done ? 'text-muted-foreground' : 'text-foreground')}>{item.text}</span>
          </li>)}
        </ul>}
      </div>
    </details>}
    {reason && <p className="flex items-start gap-1.5 pl-9 text-muted-foreground">
      <Info aria-hidden="true" className="mt-px size-3 shrink-0" />
      <span className="min-w-0 break-words">{reason}</span>
    </p>}
    {error && <p role="alert" className="pl-9 text-destructive">{error}</p>}
  </section>
}
