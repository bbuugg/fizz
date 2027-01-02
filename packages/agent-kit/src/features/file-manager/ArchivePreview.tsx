/** 压缩包虚拟目录浏览与选择，解压仍提交现有文件后台任务。 */
import { useMemo, useState } from 'react'
import { ArrowLeft, ChevronRight, File, Folder, Home, PackageOpen } from 'lucide-react'
import type { FmArchiveEntry } from '@fizz/workspace'
import type { FmExtractOptions } from '@fizz/workspace/archive'
import { fmArchiveBaseName } from '@fizz/workspace/archive'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ExtractDialog } from '@fizz/agent-kit/features/file-browser/archive-dialogs'
import { applySelection } from '@fizz/agent-kit/features/file-browser/browser-selection'
import { formatSize } from '@fizz/agent-kit/features/file-browser/file-kind'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { archiveChildren, archiveExtraction, type ArchiveScope } from './archive-tree'

export type ArchiveExtract = (path: string, to: string, options?: FmExtractOptions) => Promise<boolean>

export function ArchivePreview({ entry, entries, truncated, onExtract, onPickDirectory }: {
  entry: BrowserEntry; entries: FmArchiveEntry[]; truncated?: boolean
  onExtract?: ArchiveExtract; onPickDirectory?: () => Promise<string | null>
}) {
  const t = useT()
  const [directory, setDirectory] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [request, setRequest] = useState<{ options: FmExtractOptions; description: string } | null>(null)
  const nodes = useMemo(() => archiveChildren(entries, directory), [entries, directory])
  const navigate = (path: string) => { setDirectory(path); setSelected(new Set()); setAnchor(null) }
  const requestExtract = (scope: ArchiveScope) => setRequest({ options: archiveExtraction(scope, directory, selected),
    description: scope === 'all' ? t('解压全部') : scope === 'directory' ? t('解压当前目录内容') : t('解压选中项（{count}）', { count: selected.size }) })
  const parts = directory.split('/').filter(Boolean)
  return <div className="flex h-full min-h-0 flex-col gap-2 p-2">
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-auto text-xs text-muted-foreground">{t('包内 {count} 项', { count: entries.length })}</span>
      {onExtract && <>
        <Button size="sm" variant="outline" disabled={!selected.size} onClick={() => requestExtract('selected')}><PackageOpen className="size-3.5" />{t('解压选中项（{count}）', { count: selected.size })}</Button>
        {directory && <Button size="sm" variant="outline" onClick={() => requestExtract('directory')}>{t('解压当前目录内容')}</Button>}
        <Button size="sm" onClick={() => requestExtract('all')}>{t('解压全部')}</Button>
      </>}
    </div>
    {truncated && <p className="text-xs text-muted-foreground">{t('列表已截断；解压全部或所选目录时仍包含未显示的条目。')}</p>}
    <nav aria-label={t('包内路径')} className="flex shrink-0 items-center gap-1 overflow-x-auto">
      <Button size="icon-sm" variant="ghost" disabled={!directory} aria-label={t('返回上级目录')} onClick={() => navigate(parts.slice(0, -1).join('/'))}><ArrowLeft className="size-4" /></Button>
      <Button size="icon-sm" variant="ghost" aria-label={t('压缩包根目录')} onClick={() => navigate('')}><Home className="size-4" /></Button>
      {parts.map((part, i) => <span key={parts.slice(0, i + 1).join('/')} className="flex shrink-0 items-center gap-1">
        <ChevronRight className="size-3 text-muted-foreground" aria-hidden="true" />
        <Button size="sm" variant="ghost" onClick={() => navigate(parts.slice(0, i + 1).join('/'))}>{part}</Button>
      </span>)}
    </nav>
    <div className="min-h-0 flex-auto overflow-auto overscroll-contain">
      <ul className="space-y-1">
        {nodes.map(node => <li key={node.path} className={cn('flex items-center gap-2 rounded-md px-2', selected.has(node.path) && 'bg-accent')}>
          <Checkbox checked={selected.has(node.path)} aria-label={t('选择 {name}', { name: node.name })} onCheckedChange={checked => {
            setSelected(old => { const next = new Set(old); if (checked) next.add(node.path); else next.delete(node.path); return next })
            setAnchor(node.path)
          }} />
          <Button variant="ghost" className="min-w-0 flex-1 justify-start px-1 text-foreground" aria-pressed={selected.has(node.path)}
            onClick={event => {
              const result = applySelection(nodes.map(n => n.path), selected, anchor, node.path, event)
              setSelected(result.selected); setAnchor(result.anchor)
            }} onDoubleClick={() => { if (node.isDir) navigate(node.path) }}>
            {node.isDir ? <Folder className="size-4 shrink-0" /> : <File className="size-4 shrink-0 text-muted-foreground" />}
            <span className="truncate">{node.name}</span>
          </Button>
          {node.isDir ? <Button size="icon-sm" variant="ghost" aria-label={t('打开目录 {name}', { name: node.name })} onClick={() => navigate(node.path)}><ChevronRight className="size-4" /></Button>
            : <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{node.size < 0 ? '—' : formatSize(node.size)}</span>}
        </li>)}
      </ul>
      {!nodes.length && <p className="p-6 text-center text-sm text-muted-foreground">{t('此目录为空')}</p>}
    </div>
    {onExtract && <ExtractDialog open={!!request} archive={entry} defaultTarget={fmArchiveBaseName(entry.path)} description={request?.description}
      onPickDirectory={onPickDirectory} onOpenChange={open => { if (!open) setRequest(null) }}
      onConfirm={to => { if (request) void onExtract(entry.path, to, request.options) }} />}
  </div>
}
