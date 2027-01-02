/** 图片专用 diff：并排 / 单侧、透明底、原尺寸与全屏缩放；SVG 永远作为 img 资源而非可执行文档。 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Columns2, FileImage, PanelLeft, PanelRight, RefreshCw } from 'lucide-react'
import type { GitImageDiff, GitImageSide } from '@fizz/workspace/git'
import { Button } from '@fizz/ui/button'
import { ImageViewer } from '@fizz/ui/image-viewer'
import { Spinner } from '@fizz/ui/spinner'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { sameImageDiff } from './image-diff-state'

export interface GitImageDiffSource {
  api: NonNullable<AgentApp['api']>
  workspaceId: string
  repo?: string
  /** 同时传入时为版本比较；FIRST_PARENT 表示目标提交的第一父提交（根提交为空树）。 */
  from?: string
  to?: string
  staged?: boolean
  refreshKey?: string | number
}

function ImageSide({ side, label, actualSize, onZoom }: { side: GitImageSide; label: string; actualSize: boolean; onZoom: (side: GitImageSide) => void }) {
  const t = useT()
  const [dimensions, setDimensions] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => { setDimensions(''); setFailed(false) }, [side.dataUrl])
  let notice: string | undefined
  if (side.state === 'missing') notice = t('此版本没有图片（新增或删除）')
  else if (side.state === 'too-large') notice = t('图片超过 8 MB，无法在差异中预览')
  else if (side.state === 'unsupported') notice = side.error ? t(side.error) : t('不支持的图片格式')
  else if (side.state === 'error') notice = side.error ? t(side.error) : t('图片读取失败')
  else if (failed) notice = t('图片解码失败：格式不受支持或文件已损坏')
  return <figure className="min-w-0 overflow-hidden rounded-lg border bg-background">
    <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-2 text-xs">
      <span className="font-medium text-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={`${side.path} · ${side.revision}`}>{side.path}</span>
      <span className="text-muted-foreground tabular-nums">{dimensions}{side.size !== undefined ? ` · ${(side.size / 1024).toFixed(1)} KB` : ''}</span>
    </figcaption>
    <div className="flex aspect-square items-center justify-center overflow-auto bg-muted p-3"
      style={{ backgroundImage: 'repeating-conic-gradient(var(--background) 0% 25%, var(--muted) 0% 50%)', backgroundSize: '16px 16px' }}>
      {notice ? <p role={side.state === 'error' || failed ? 'alert' : undefined} className="max-w-full break-words text-center text-sm text-muted-foreground">{notice}</p>
        : side.dataUrl ? <button type="button" aria-label={t('放大图片：{label}', { label })}
          className={cn('flex cursor-zoom-in items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', actualSize ? 'm-auto shrink-0' : 'h-full w-full')}
          onClick={() => onZoom(side)}>
          <img src={side.dataUrl} alt={`${label} · ${side.path}`} decoding="async"
            className={actualSize ? 'max-w-none shrink-0' : 'max-h-full max-w-full object-contain'}
            onLoad={event => setDimensions(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`)}
            onError={() => setFailed(true)} />
        </button> : <p className="text-sm text-muted-foreground">{t('图片读取失败')}</p>}
    </div>
  </figure>
}

export function GitImageDiffView({ path, source, fill, hideHeader, headerStart, headerEnd, onOpenInFiles }: {
  path: string; source: GitImageDiffSource; fill?: boolean; hideHeader?: boolean
  headerStart?: ReactNode; headerEnd?: ReactNode; onOpenInFiles?: () => void
}) {
  const t = useT()
  const { workspaceId, repo, from, to, staged, refreshKey } = source
  const apiRef = useRef(source.api)
  apiRef.current = source.api
  const [data, setData] = useState<GitImageDiff>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<'split' | 'before' | 'after'>('split')
  const [actualSize, setActualSize] = useState(false)
  const [zoom, setZoom] = useState<GitImageSide>()
  const identity = `${workspaceId}\0${repo ?? ''}\0${path}\0${from ?? ''}\0${to ?? ''}\0${staged ? 1 : 0}`
  const loadedIdentity = useRef('')
  useEffect(() => {
    let disposed = false
    const identityChanged = loadedIdentity.current !== identity
    if (identityChanged) { setData(undefined); setZoom(undefined); setError('') }
    void apiRef.current.gitWorkbench(workspaceId, { view: 'image', path, from, to, staged }, repo).then(result => {
      if (disposed) return
      if (!result.imageDiff) throw new Error(t('图片读取失败'))
      loadedIdentity.current = identity
      setData(previous => sameImageDiff(previous, result.imageDiff!) ? previous : result.imageDiff)
      setError('')
    }).catch(error => {
      // 同一目标刷新失败保留旧图不叠加错误；首次/切换目标失败才显示错误
      if (!disposed && identityChanged) setError(t(error instanceof Error ? error.message : String(error)))
    })
    return () => { disposed = true }
  }, [workspaceId, repo, path, from, to, staged, refreshKey, retry, identity, t])
  const before = t('修改前')
  const after = t('修改后')
  return <div className={cn('@container/image-diff flex min-w-0 flex-col', fill && 'h-full min-h-0')}>
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1 text-xs">
      {headerStart}
      {!hideHeader && <span className="min-w-0 flex-1 truncate text-foreground" title={path}>{path}</span>}
      {data?.before.state === 'missing' && data.after.state === 'ready' && <span className="text-muted-foreground">{t('新增图片')}</span>}
      {data?.after.state === 'missing' && data.before.state === 'ready' && <span className="text-muted-foreground">{t('已删除图片')}</span>}
      <SegmentedToggle value={mode} onChange={setMode} options={[
        { value: 'split', label: t('并排'), icon: <Columns2 className="size-3.5" /> },
        { value: 'before', label: before, icon: <PanelLeft className="size-3.5" /> },
        { value: 'after', label: after, icon: <PanelRight className="size-3.5" /> }
      ]} />
      <Button type="button" variant="ghost" size="sm" aria-pressed={actualSize} onClick={() => setActualSize(value => !value)}>{t('原始尺寸')}</Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('刷新')} onClick={() => setRetry(value => value + 1)}><RefreshCw className="size-3.5" aria-hidden="true" /></Button>
      {onOpenInFiles && data?.after.state !== 'missing' && <Button type="button" variant="ghost" size="icon-sm" aria-label={t('在文件面板中打开')} title={t('在文件面板中打开')} onClick={onOpenInFiles}><FileImage className="size-3.5" aria-hidden="true" /></Button>}
      {headerEnd}
    </div>
    <div data-git-diff-scroll className={cn('overflow-auto p-3', fill && 'min-h-0 flex-1')}>
      {error && <p role="alert" className="mb-3 break-words text-sm text-destructive">{error}</p>}
      {!data && !error && <div role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Spinner className="size-4" />{t('读取图片差异…')}</div>}
      {data && <div className={cn('grid gap-3', mode === 'split' && '@min-[36rem]/image-diff:grid-cols-2')}>
        {mode !== 'after' && <ImageSide side={data.before} label={before} actualSize={actualSize} onZoom={setZoom} />}
        {mode !== 'before' && <ImageSide side={data.after} label={after} actualSize={actualSize} onZoom={setZoom} />}
      </div>}
    </div>
    <ImageViewer src={zoom?.dataUrl ?? ''} alt={zoom?.path} open={!!zoom} onOpenChange={open => { if (!open) setZoom(undefined) }} />
  </div>
}
