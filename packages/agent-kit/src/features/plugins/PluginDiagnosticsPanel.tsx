import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginDiagnostics, PluginLogEntry } from '@fizz/contracts'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'

type Props = {
  pluginId: string
  api: NonNullable<AgentApp['api']>
  copy: (text: string, label: string) => Promise<void>
}

export function PluginDiagnosticsPanel(props: Props) {
  const tr = useT()
  const [open, setOpen] = useState(false)
  return (
    <details className="rounded-xl border p-3 text-sm" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{tr('日志与错误诊断')}</summary>
      {open && <DiagnosticsBody {...props} />}
    </details>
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
      if (ticket === sequence.current) setFailed(true)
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
  const rows = (snapshot?.entries ?? []).filter(line => level === 'all' || line.level === level)
    .map(line => ({ level: line.level, text: format(line) })).filter(row => row.text.toLowerCase().includes(needle))
  const last = snapshot?.lastError
  return (
    <div className="mt-3 min-w-0 space-y-3 text-xs" aria-busy={busy}>
      <p className="text-muted-foreground">{tr('只保留本次服务运行期间的最近 200 条，最新在前。复制前请检查敏感信息。')}</p>
      {snapshot?.retryAt && <p role="status">{tr('插件已暂时隔离，可在 {time} 后重试。', { time: new Date(snapshot.retryAt).toLocaleString() })}</p>}
      {last && <div className="space-y-2 rounded-lg bg-muted p-3">
        <div className="flex items-center justify-between gap-2">
          <strong className="text-destructive">{tr('最近一次错误')}</strong>
          <Button size="xs" variant="outline" onClick={() => void copy(format(last), tr('错误详情'))}>{tr('复制错误')}</Button>
        </div>
        <p className="select-text whitespace-pre-wrap break-all font-mono">{format(last)}</p>
      </div>}
      <div className="flex flex-wrap items-center gap-1">
        {(['all', 'info', 'warn', 'error'] as const).map(key => <Button key={key} size="xs"
          aria-pressed={level === key} variant={level === key ? 'default' : 'ghost'} onClick={() => setLevel(key)}>{labels[key]}</Button>)}
      </div>
      <Input variant="muted" type="search" value={query} onChange={e => setQuery(e.target.value)}
        aria-label={tr('搜索日志')} placeholder={tr('搜索日志')} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void load('read')}>{tr('刷新')}</Button>
        <Button size="xs" variant="outline" disabled={!rows.length} onClick={() => void copy(rows.map(row => row.text).join('\n'), tr('运行日志'))}>
          {tr('复制日志')} ({rows.length})
        </Button>
        {confirmClear ? <>
          <Button size="xs" variant="destructive" disabled={busy} onClick={() => { setConfirmClear(false); void load('clear') }}>{tr('确认清空此插件全部诊断')}</Button>
          <Button size="xs" variant="ghost" onClick={() => setConfirmClear(false)}>{tr('取消')}</Button>
        </> : <Button size="xs" variant="ghost" disabled={busy || (!last && !snapshot?.entries.length)} onClick={() => setConfirmClear(true)}>{tr('清空')}</Button>}
      </div>
      {failed && <p role="alert" className="text-destructive">{tr('日志请求失败，请重试')}</p>}
      {busy ? <p role="status">{tr('加载中…')}</p> : rows.length ? (
        <ol className="max-h-80 select-text divide-y overflow-auto rounded-lg bg-muted px-3 font-mono" tabIndex={0} aria-label={tr('运行日志')}>
          {rows.map((row, i) => <li key={i} className="whitespace-pre-wrap break-all py-2" data-level={row.level}>
            <span className={row.level === 'error' ? 'text-destructive' : 'text-foreground'}>{row.text}</span>
          </li>)}
        </ol>
      ) : !failed && <p role="status" className="text-muted-foreground">{snapshot?.entries.length ? tr('没有匹配的日志') : tr('暂无运行日志')}</p>}
    </div>
  )
}
