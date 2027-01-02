import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, ChevronDown, Copy, FileText, LoaderCircle, RefreshCw, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { PluginDiagnostics, PluginLogEntry } from '@fizz/plugin/plugin-diagnostics'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import { Button } from '@fizz/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@fizz/ui/collapsible'
import { Input } from '@fizz/ui/input'
import { SettingsGroup } from '@fizz/ui/settings-navigation'
import { ToggleGroup, ToggleGroupItem } from '@fizz/ui/toggle-group'

type Props = {
  pluginId: string
  api: NonNullable<AgentApp['api']>
  copy: (text: string, label: string) => Promise<void>
}

export function PluginDiagnosticsPanel(props: Props) {
  const tr = useT()
  const [open, setOpen] = useState(false)
  return (
    <SettingsGroup title={tr('日志与错误诊断')}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="h-auto min-h-11 w-full justify-start gap-2 rounded-none px-3.5 py-3 text-left hover:bg-primary-soft">
            <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', !open && '-rotate-90')} />
            <span className="flex-1 font-normal">{tr('运行日志')}</span>
            <span className="text-xs font-normal text-muted-foreground">{open ? tr('收起') : tr('展开')}</span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          {open && <DiagnosticsBody {...props} />}
        </CollapsibleContent>
      </Collapsible>
    </SettingsGroup>
  )
}

function DiagnosticsBody({ api, pluginId, copy }: Props) {
  const tr = useT()
  const [snapshot, setSnapshot] = useState<PluginDiagnostics>()
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [level, setLevel] = useState<PluginLogEntry['level'] | 'all'>('all')
  const [query, setQuery] = useState('')
  const sequence = useRef(0)
  const load = useCallback(async (action: 'read' | 'clear') => {
    const ticket = ++sequence.current
    setBusy(true)
    setFailed(false)
    try {
      const data = await api.pluginDiagnostics(pluginId, action)
      if (ticket === sequence.current) setSnapshot(data)
    } catch {
      if (ticket === sequence.current) {
        setFailed(true)
        // 已有日志时刷新失败保留旧日志不叠加错误；清空是用户动作，失败用 toast 反馈
        if (action === 'clear') toast.error(tr('日志请求失败，请重试'))
      }
    } finally {
      if (ticket === sequence.current) setBusy(false)
    }
  }, [api, pluginId])
  useEffect(() => {
    void load('read')
    return () => { sequence.current++ }
  }, [load])

  const labels = { all: tr('全部'), info: tr('信息'), warn: tr('警告'), error: tr('错误') }
  const sources = { load: tr('模块加载'), mount: tr('插件挂载'), rpc: 'RPC', process: tr('隔离进程'), plugin: tr('插件') }
  const format = (line: PluginLogEntry) => [
    new Date(line.at).toLocaleString(), labels[line.level], sources[line.source], line.method,
    line.durationMs !== undefined ? `${line.durationMs} ms` : '', line.message
  ].filter(Boolean).join(' · ')
  const needle = query.trim().toLowerCase()
  const rows = (snapshot?.entries ?? [])
    .filter(line => level === 'all' || line.level === level)
    .map(line => ({ line, text: format(line) }))
    .filter(row => row.text.toLowerCase().includes(needle))
  const last = snapshot?.lastError
  const failedWithoutSnapshot = failed && !snapshot

  return (
    <div className="min-w-0 space-y-4 border-t border-border/60 p-3.5 text-xs" aria-busy={busy}>
      <p className="leading-relaxed text-muted-foreground">
        {tr('只保留本次服务运行期间的最近 200 条，最新在前。复制前请检查敏感信息。')}
      </p>
      {snapshot?.retryAt && (
        <p role="status" className="flex items-start gap-2 leading-relaxed text-muted-foreground">
          <AlertCircle aria-hidden className="size-4 shrink-0" />
          {tr('插件已暂时隔离，可在 {time} 后重试。', { time: new Date(snapshot.retryAt).toLocaleString() })}
        </p>
      )}
      {last && (
        <div className="space-y-2 rounded-lg border border-border/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium text-destructive">
              <AlertCircle aria-hidden className="size-3.5" />{tr('最近一次错误')}
            </span>
            <Button type="button" size="xs" variant="outline" onClick={() => void copy(format(last), tr('错误详情'))}>
              <Copy aria-hidden />{tr('复制错误')}
            </Button>
          </div>
          <p className="select-text whitespace-pre-wrap wrap-anywhere font-mono leading-relaxed text-foreground">{format(last)}</p>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <ToggleGroup
          value={[level]}
          onValueChange={values => {
            const next = values[0]
            if (next === 'all' || next === 'info' || next === 'warn' || next === 'error') setLevel(next)
          }}
          size="sm"
          spacing={1}
          aria-label={tr('日志级别')}
          className="max-w-full rounded-md bg-muted p-0.5"
        >
          {(['all', 'info', 'warn', 'error'] as const).map(key => (
            <ToggleGroupItem key={key} value={key}
              className="h-7 min-w-0 rounded-sm px-2.5 text-xs text-muted-foreground data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-sm">
              {labels[key]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void load('read')}>
            <RefreshCw aria-hidden className={busy ? 'animate-spin motion-reduce:animate-none' : undefined} />{tr('刷新')}
          </Button>
          <Button type="button" size="xs" variant="outline" disabled={busy || !rows.length}
            onClick={() => void copy(rows.map(row => row.text).join('\n'), tr('运行日志'))}>
            <Copy aria-hidden />{tr('复制日志')} ({rows.length})
          </Button>
          <Button type="button" size="xs" variant="ghost" disabled={busy || (!last && !snapshot?.entries.length)} onClick={() => setConfirmClear(true)}>
            <Trash2 aria-hidden />{tr('清空')}
          </Button>
        </div>
      </div>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input variant="muted" type="search" value={query} onChange={e => setQuery(e.target.value)}
          className="pl-8" aria-label={tr('搜索日志')} placeholder={tr('搜索日志')} />
      </div>

      {failedWithoutSnapshot && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 p-3">
          <AlertCircle aria-hidden className="size-4 shrink-0 text-destructive" />
          <span className="flex-1 text-destructive">{tr('日志请求失败，请重试')}</span>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void load('read')}>{tr('重试')}</Button>
        </div>
      )}
      {busy ? (
        <div role="status" className="flex min-h-24 items-center justify-center gap-2 text-muted-foreground">
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />{tr('加载中…')}
        </div>
      ) : rows.length ? (
        <ol className="max-h-80 select-text divide-y divide-border/60 overflow-auto overscroll-contain rounded-lg border border-border/60 focus-visible:outline-2 focus-visible:outline-ring"
          tabIndex={0} aria-label={tr('运行日志')}>
          {rows.map(({ line }, i) => (
            <li key={i} className="space-y-1.5 px-3 py-2.5" data-level={line.level}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
                <span className={cn('font-medium', line.level === 'error' && 'text-destructive')}>
                  {labels[line.level]}
                </span>
                <time dateTime={new Date(line.at).toISOString()}>{new Date(line.at).toLocaleString()}</time>
                <span>{sources[line.source]}</span>
                {line.method && <span className="wrap-anywhere font-mono">{line.method}</span>}
                {line.durationMs !== undefined && <span>{line.durationMs} ms</span>}
              </div>
              <p className="whitespace-pre-wrap wrap-anywhere font-mono leading-relaxed text-foreground">{line.message}</p>
            </li>
          ))}
        </ol>
      ) : !failedWithoutSnapshot && (
        <div role="status" className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border/60 p-4 text-muted-foreground">
          <FileText aria-hidden className="size-5" />
          <p>{snapshot?.entries.length ? tr('没有匹配的日志') : tr('暂无运行日志')}</p>
        </div>
      )}
      <ConfirmDeleteDialog
        open={confirmClear}
        title={tr('确认清空此插件全部诊断')}
        description={tr('将清空此插件的全部运行日志和最近一次错误，不仅是当前筛选结果。此操作无法撤销。')}
        confirmLabel={tr('清空')}
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => { setConfirmClear(false); void load('clear') }}
      />
    </div>
  )
}
