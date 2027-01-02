import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, Globe, TriangleAlert, Folder, Link2 } from 'lucide-react'
import { toast } from 'sonner'
import type { FileLinkInfo } from '@fizz/workspace/message-types'
import { openExternal } from '@fizz/agent-client/web-host'
import { Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { hasLinkBadge, isHardLink, linkKind, linkLabel, linkStates, type InspectLink, type LinkEntry } from './file-link'

export type LinkAction = 'open' | 'locate' | 'copy'
export const actionLabels = { open: '打开链接目标', locate: '打开目标所在位置', copy: '复制链接目标路径' }
export type OpenTarget = (info: FileLinkInfo & { path: string }, locate: boolean) => void

/** 所有操作重新查询，避免用鼠标曾经悬停过的旧目标做跳转。 */
export async function runLinkAction(entry: LinkEntry, inspect: InspectLink, action: LinkAction, open: OpenTarget, t: ReturnType<typeof useT>) {
  const kind = linkKind(entry)
  if (!kind) return
  try {
    const info = await inspect(entry.path, kind)
    if (action === 'copy' && info.target) {
      await writeClipboard(info.target)
      toast.success(t('已复制'))
    } else if (action === 'open' && kind === 'url' && info.target && /^https?:\/\//i.test(info.target)) {
      const result = await openExternal(info.target)
      if (!result.ok) toast.error(result.error ?? t('打不开这个地址'))
    } else if (info.state === 'ok' && info.path && action !== 'copy') {
      open({ ...info, path: info.path }, action === 'locate')
    } else toast.error(t(linkStates[info.state]))
  } catch (err) {
    toast.error(err instanceof Error ? err.message : t('无法解析链接'))
  }
}

function useInfo(entry: LinkEntry, inspect: InspectLink | undefined, active: boolean) {
  const kind = linkKind(entry)
  const [loaded, setLoaded] = useState<{ entry: LinkEntry; info: FileLinkInfo }>()
  useEffect(() => {
    if (!active || !kind || !inspect || entry.linkInfo?.target || entry.linkInfo?.state === 'outside') return
    let live = true
    void Promise.resolve().then(() => inspect(entry.path, kind)).then(info => {
      if (live) setLoaded({ entry, info })
    }, () => {
      if (live) setLoaded({ entry, info: { state: 'unknown' } })
    })
    return () => { live = false }
  }, [entry, kind, inspect, active])
  return loaded?.entry === entry ? loaded.info : entry.linkInfo
}

function Details({ info }: { info?: FileLinkInfo }) {
  const t = useT()
  return <span className="flex flex-col gap-1 break-all">
    {info?.target && <span className="select-text font-mono" dir="auto">{info.target}</span>}
    <span>{t(info ? linkStates[info.state] : '正在解析链接…')}</span>
  </span>
}

export function LinkIcon({ entry, inspect, children, large }: {
  entry?: LinkEntry; inspect?: InspectLink; children: ReactNode; large?: boolean
}) {
  if (!entry || !hasLinkBadge(entry)) return <>{children}</>
  return <MarkedIcon entry={entry} inspect={inspect} large={large}>{children}</MarkedIcon>
}

function MarkedIcon({ entry, inspect, children, large }: {
  entry: LinkEntry; inspect?: InspectLink; children: ReactNode; large?: boolean
}) {
  const t = useT()
  const [active, setActive] = useState(false)
  const info = useInfo(entry, inspect, active)
  const count = isHardLink(entry) ? t('硬链接数：{count}', { count: entry.nlink ?? 0 }) : ''
  const label = [t(linkLabel(entry, info)), count].filter(Boolean).join(' · ')
  const broken = info && !['ok', 'unverified'].includes(info.state)
  const Mark = broken ? TriangleAlert : !linkKind(entry) ? Link2 : ArrowUpRight
  const Target = linkKind(entry) === 'url' ? Globe : !entry.isDir && entry.type !== 'dir' && info?.isDir ? Folder : null
  return <Tooltip delayDuration={300} onOpenChange={setActive}>
    <TooltipTrigger asChild>
      <span className="relative inline-flex shrink-0" role="img" aria-label={info ? `${label} · ${t(linkStates[info.state])}` : label}>
        {Target ? <Target className={large ? 'size-10 text-primary' : 'size-4 text-primary'} /> : children}
        <Mark aria-hidden strokeWidth={3} className={`absolute -bottom-0.5 -left-0.5 rounded-sm bg-background ${large ? 'size-4' : 'size-2.5'} ${broken ? 'text-destructive' : 'text-primary'}`} />
      </span>
    </TooltipTrigger>
    <TooltipContent className="max-w-xs"><span>{label}</span>{(info || (inspect && linkKind(entry))) && <Details info={info} />}</TooltipContent>
  </Tooltip>
}

export function LinkDetails({ entry, inspect, run }: { entry: LinkEntry; inspect: InspectLink; run: (action: LinkAction) => void }) {
  const info = useInfo(entry, inspect, true)
  const t = useT()
  const url = linkKind(entry) === 'url'
  return <div className="space-y-2 text-sm">
    <div className="font-medium">{t(linkLabel(entry, info))}</div>
    <Details info={info} />
    <div className="flex flex-wrap gap-1">
      {(info?.path || (url && info?.target)) && <Button size="sm" onClick={() => run('open')}>{t(actionLabels.open)}</Button>}
      {info?.path && <Button size="sm" variant="outline" onClick={() => run('locate')}>{t(actionLabels.locate)}</Button>}
      {info?.target && <Button size="sm" variant="outline" onClick={() => run('copy')}>{t(actionLabels.copy)}</Button>}
    </div>
  </div>
}

export function LinkDialog({ entry, inspect, run, close }: { entry: LinkEntry; inspect: InspectLink; run: (action: LinkAction) => void; close: () => void }) {
  const t = useT()
  return <Dialog open onOpenChange={v => { if (!v) close() }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>{t('链接属性')}</DialogTitle><DialogDescription className="break-all">{entry.name}</DialogDescription></DialogHeader>
      <LinkDetails entry={entry} inspect={inspect} run={run} />
    </DialogContent>
  </Dialog>
}
