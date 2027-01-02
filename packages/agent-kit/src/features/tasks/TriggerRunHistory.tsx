/** Web / desktop / 手机共用的永久运行历史；列表不拉日志，展开后按字节游标增量读取。 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { TriggerRunLog, TriggerRunRecord, TriggerRunSummary } from '@fizz/workspace/trigger-types'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@fizz/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Label } from '@fizz/ui/label'
import { InlineDeleteButton } from '@fizz/agent-kit/shared/components/InlineDeleteButton'
import { useT } from '@fizz/agent-kit/shared/lib/language'

const STATUS = {
  running: '运行中', done: '成功', failed: '失败', canceled: '已取消',
  timeout: '已超时', interrupted: '服务中断，结果未知'
} as const

export function WorkspaceTriggerRunHistory({ api, workspaces }: { api: AgentApi; workspaces: AgentWorkspace[] }) {
  const t = useT()
  const [workspaceId, setWorkspaceId] = useState('')
  const local = workspaces.filter(workspace => workspace.path && !workspace.remote && !workspace.container)
  const selected = local.find(workspace => workspace.id === workspaceId)
  return <Dialog>
    <DialogTrigger asChild><Button type="button" variant="ghost" size="sm">{t('工作区运行历史')}</Button></DialogTrigger>
    <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t('工作区运行历史')}</DialogTitle>
        <DialogDescription>{t('任务删除后，仍可在这里查看和清理已保存的命令 / 脚本历史。')}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-3 overflow-y-auto" data-dialog-scroll="">
        <Label htmlFor="trigger-history-workspace">{t('选择工作区')}</Label>
        <Select items={Object.fromEntries(local.map(workspace => [workspace.id, workspace.name]))} value={selected?.id ?? null} onValueChange={setWorkspaceId}>
          <SelectTrigger id="trigger-history-workspace" variant="muted"><SelectValue placeholder={t('选择工作区')} /></SelectTrigger>
          <SelectContent>{local.map(workspace => <SelectItem key={workspace.id} value={workspace.id}>{workspace.name}</SelectItem>)}</SelectContent>
        </Select>
        {selected && <TriggerRunHistory api={api} workspaceId={selected.id} />}
      </div>
    </DialogContent>
  </Dialog>
}

export function TriggerRunHistory(props: { api: AgentApi; workspaceId: string; triggerId?: string }) {
  // 切项目 / 规则就换现场；旧请求不能把上一条任务的日志写回新页面。
  return <History key={`${props.workspaceId}:${props.triggerId}`} {...props} />
}

function History({ api, workspaceId, triggerId }: { api: AgentApi; workspaceId: string; triggerId?: string }) {
  const t = useT()
  const [all, setAll] = useState(!triggerId)
  const scopeRef = useRef(all)
  scopeRef.current = all
  const pagedRef = useRef(false)
  const [runs, setRuns] = useState<TriggerRunSummary[]>([])
  const [cursor, setCursor] = useState<string>()
  const [selected, setSelected] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [moreLoading, setMoreLoading] = useState(false)
  const [armed, setArmed] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    setLoading(true)
    setError('')
    const refresh = async (): Promise<void> => {
      try {
        if (pagedRef.current) return // 用户翻到旧页时不把现场强行刷新回首页。
        const page = await api.listTriggerRuns(workspaceId, all ? undefined : triggerId)
        if (!alive || pagedRef.current) return
        setRuns(page.runs)
        setCursor(page.nextCursor)
        setError('')
      } catch (err) { if (alive) setError(String(err instanceof Error ? err.message : err)) }
      finally {
        if (alive) { setLoading(false); timer = setTimeout(() => void refresh(), 8_000) }
      }
    }
    void refresh()
    return () => { alive = false; clearTimeout(timer) }
  }, [api, workspaceId, triggerId, all, version])

  const remove = async (id: string): Promise<void> => {
    setDeleting(true)
    try {
      await api.deleteTriggerRun(workspaceId, id)
      if (selected === id) setSelected(null)
      setRuns(old => old.filter(run => run.id !== id))
      pagedRef.current = false
      setVersion(v => v + 1)
    } catch (err) { toast.error(String(err instanceof Error ? err.message : err)) }
    finally { setArmed(null); setDeleting(false) }
  }
  const loadMore = async (): Promise<void> => {
    if (!cursor || moreLoading) return
    const scope = all
    pagedRef.current = true
    setMoreLoading(true)
    try {
      const page = await api.listTriggerRuns(workspaceId, all ? undefined : triggerId, cursor)
      if (scopeRef.current !== scope) return
      setRuns(old => [...old, ...page.runs.filter(run => !old.some(existing => existing.id === run.id))])
      setCursor(page.nextCursor)
    } catch (err) { toast.error(String(err instanceof Error ? err.message : err)) }
    finally { setMoreLoading(false) }
  }

  return <section className="space-y-2" aria-label={t('运行记录')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium">{t('运行记录')}</h3>
      <div className="flex flex-wrap gap-1">
        {triggerId && <Button type="button" variant="ghost" size="sm" aria-pressed={all} onClick={() => { pagedRef.current = false; setAll(v => !v); setRuns([]); setSelected(null); setCursor(undefined); setArmed(null) }}>
          {all ? t('只看此任务') : t('工作区全部记录（含已删任务）')}
        </Button>}
        <Button type="button" variant="ghost" size="sm" onClick={() => { pagedRef.current = false; setVersion(v => v + 1) }}>{t('刷新')}</Button>
      </div>
    </div>
    <p className="break-all text-xs leading-5 text-muted-foreground">{t('历史保存在工作区 .fizz/trigger-runs/，不会自动删除。每次日志最多 10 MiB；磁盘写入跟不上时也会停止保存后续输出。输出可能包含敏感信息，请谨慎分享。')}</p>
    {/* 已有列表时轮询失败静默保留，等待下次刷新恢复；只有空列表才把错误当主状态显示 */}
    {error && runs.length === 0 && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {runs.length === 0 && !error && <p className="text-xs text-muted-foreground">{loading ? t('加载中…') : t('暂无运行记录（只记录启用历史保存后的运行）')}</p>}
    <div className="divide-y divide-border">
      {runs.map(run => <div key={run.id} className="space-y-2 py-2">
        <div className="flex items-start gap-2">
          <button type="button" aria-expanded={selected === run.id} className="min-w-0 flex-1 space-y-1 text-left text-sm" onClick={() => { setSelected(selected === run.id ? null : run.id); setArmed(null) }}>
            <span className="block truncate text-foreground">{all ? `${run.triggerName} · ` : ''}{new Date(run.startedAt).toLocaleString()}</span>
            <span className="block text-xs text-muted-foreground">{t(STATUS[run.status])} · {run.source === 'manual' ? t('手动运行') : t('定时触发')}{run.finishedAt ? ` · ${((run.finishedAt - run.startedAt) / 1000).toFixed(1)}s` : ''}</span>
          </button>
          {run.status !== 'running' && !deleting && <InlineDeleteButton
            title={t('删除此运行记录及日志（不可恢复）')}
            armed={armed === run.id}
            className="size-7 shrink-0 opacity-100"
            onArm={() => setArmed(run.id)}
            onConfirm={() => void remove(run.id)}
          />}
        </div>
        {selected === run.id && <RunLog key={run.id} api={api} workspaceId={workspaceId} id={run.id} />}
      </div>)}
    </div>
    {cursor && <Button type="button" variant="outline" size="sm" disabled={moreLoading} onClick={() => void loadMore()}>{t('加载更多')}</Button>}
  </section>
}

function RunLog({ api, workspaceId, id }: { api: AgentApi; workspaceId: string; id: string }) {
  const t = useT()
  const [run, setRun] = useState<TriggerRunRecord>()
  const [logs, setLogs] = useState<TriggerRunLog[]>([])
  const [previewLimited, setPreviewLimited] = useState(false)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    let offset = 0
    let count = 0
    let timer: ReturnType<typeof setTimeout>
    setLogs([])
    setPreviewLimited(false)
    const read = async (): Promise<void> => {
      try {
        const page = await api.getTriggerRunLogs(workspaceId, id, offset)
        if (!alive) return
        offset = page.nextOffset
        setRun(page.run)
        setError('')
        count += page.logs.length
        if (count > 400) setPreviewLimited(true)
        setLogs(old => [...old, ...page.logs].slice(-400))
        if (page.hasMore || page.run.status === 'running') timer = setTimeout(() => void read(), page.hasMore ? 50 : 1_200)
      } catch (err) { if (alive) setError(String(err instanceof Error ? err.message : err)) }
    }
    void read()
    return () => { alive = false; clearTimeout(timer) }
  }, [api, workspaceId, id, retry])
  const download = async (): Promise<void> => {
    setDownloading(true)
    try { await api.downloadTriggerRun(workspaceId, id) }
    catch (err) { toast.error(String(err instanceof Error ? err.message : err)) }
    finally { setDownloading(false) }
  }
  return <div className="space-y-2">
    {run && <>
      <p className="break-all text-xs text-muted-foreground">{t('执行目录')}：{run.cwd}</p>
      <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all">{run.command ?? JSON.stringify(run.action, null, 2)}</pre>
      <p className="text-xs text-muted-foreground">{t('状态')}：{t(STATUS[run.status])} · {t('退出码')}：{run.exitCode ?? '—'}{run.reason ? ` · ${run.reason}` : ''}</p>
      {run.error && <p className="break-all text-xs text-destructive">{run.status === 'interrupted' ? t('服务中断，执行结果未知') : run.error}</p>}
      {run.logTruncated && <p className="text-xs text-destructive">{t('日志达到容量或写入缓冲上限，后续输出未保存。')}</p>}
    </>}
    {error && <div role="alert" className="text-xs text-destructive">{error}<Button type="button" variant="ghost" size="sm" onClick={() => setRetry(v => v + 1)}>{t('重试')}</Button></div>}
    <pre tabIndex={0} aria-label={t('输出日志')} className="max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-all">{logs.length ? logs.map((log, index) => <span key={index} className={log.stream === 'stderr' ? 'text-destructive' : log.stream === 'system' ? 'text-muted-foreground' : 'text-foreground'}>{`[${new Date(log.at).toLocaleTimeString()} ${log.stream}] ${log.text}`}</span>) : t('暂无输出')}</pre>
    {previewLimited && <p className="text-xs text-muted-foreground">{t('页面仅预览最近 400 段输出，下载可查看全部已保存日志。')}</p>}
    <Button type="button" variant="outline" size="sm" disabled={downloading || !run || run.status === 'running'} onClick={() => void download()}>{t('下载日志（JSONL）')}</Button>
  </div>
}
