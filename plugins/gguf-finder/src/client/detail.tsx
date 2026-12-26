import { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  HardDriveDownload,
  Loader2,
  RefreshCw
} from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Skeleton } from '@fizz/ui/skeleton'
import { Switch } from '@fizz/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { cn } from '@fizz/plugin-sdk/utils'
import {
  buildFileUrl,
  buildRepoPageUrl,
  formatShortDate,
  humanizeCount
} from '../shared/format'
import type {
  MirrorBase,
  ModelSummary,
  ReadmeResponse,
  TreeGroup,
  TreeItem,
  TreeResponse
} from '../shared/types'
import { copyText, mirrorLabel, mirrorShortLabel, pipelineLabel } from './helpers'
import { Markdown } from './markdown'

type Translate = (key: string, vars?: Record<string, string | number>) => string

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return '未知错误'
}

function groupTitle(t: Translate, group: TreeGroup): string {
  if (group.kind === 'quant' && group.bit !== null) return `${group.bit}-bit`
  if (group.kind === 'unknown') return t('其他 GGUF')
  return t('其他文件（非 GGUF）')
}

function itemPathHint(item: TreeItem): string {
  const first = item.paths[0] ?? ''
  if (item.total > 1) {
    // 分片只展示文件名主干，避免卡片被长文件名撑开
    return first.replace(/-\d{5}-of-\d{5}(?=\.gguf$)/i, '')
  }
  return first
}

function ItemCard({
  item,
  t,
  onOpen
}: {
  item: TreeItem
  t: Translate
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/45 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 break-all text-sm font-medium text-foreground">{item.label}</span>
        <Download className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </div>
      {itemPathHint(item) !== item.label ? (
        <span className="block truncate font-mono text-[11px] text-muted-foreground" title={itemPathHint(item)}>
          {itemPathHint(item)}
        </span>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="secondary" className="font-mono text-[11px]">
          {item.size > 0 ? formatBytesShort(item.size) : '—'}
        </Badge>
        {item.total > 1 ? (
          <Badge variant="outline" className="text-[11px]">
            {t('{count} 片', { count: item.total })}
          </Badge>
        ) : null}
      </div>
    </button>
  )
}

function formatBytesShort(bytes: number): string {
  const n = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = n
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  if (index === 0) return `${Math.round(value)} B`
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(2)} ${units[index]}`
}

function ItemDialog({
  item,
  mirror,
  repoId,
  t,
  notify,
  onClose
}: {
  item: TreeItem | null
  mirror: MirrorBase
  repoId: string
  t: Translate
  notify: Context['notify']
  onClose: () => void
}) {
  if (!item) return null
  const urls = item.paths.map((path) => buildFileUrl(mirror, repoId, path))
  const allUrl = urls.join('\n')

  async function copyOne(url: string) {
    const ok = await copyText(url)
    if (ok) notify.success(t('已复制直链'))
    else notify.error(t('复制失败，请手动选择链接'))
  }

  async function copyAll() {
    const ok = await copyText(allUrl)
    if (ok) notify.success(t('已复制全部 {count} 条直链', { count: urls.length }))
    else notify.error(t('复制失败，请手动选择链接'))
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <HardDriveDownload className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 break-all">{item.label}</span>
          </DialogTitle>
          <DialogDescription>
            {t('大小：{size}', { size: formatBytesShort(item.size) })}
            {' · '}
            {mirrorShortLabel(mirror)}
          </DialogDescription>
        </DialogHeader>

        {item.total > 1 ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {t('分片模型：请把全部 {count} 个分片下载到同一目录，缺一片都无法合并加载。', {
                count: item.total
              })}
            </span>
          </div>
        ) : null}

        <div className="max-h-[45vh] space-y-2 overflow-y-auto pr-0.5">
          {item.paths.map((path, index) => {
            const url = urls[index]
            const shardSize = item.sizes[index] ?? 0
            return (
              <div key={path} className="rounded-xl border border-border bg-card p-2.5">
                {item.total > 1 ? (
                  <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      {t('分片 {index} / {count}', {
                        index: index + 1,
                        count: item.total
                      })}
                    </span>
                    <span className="font-mono">{formatBytesShort(shardSize)}</span>
                  </div>
                ) : null}
                <div className="break-all font-mono text-[11px] text-foreground">{path}</div>
                <div className="mt-2 flex items-center gap-1.5">
                  <Input
                    variant="muted"
                    readOnly
                    value={url}
                    onFocus={(event) => event.currentTarget.select()}
                    className="h-8 min-w-0 flex-1 font-mono text-[11px]"
                    aria-label={t('直链与下载')}
                  />
                  <Button
                    variant="outline"
                    size="icon-sm"
                    title={t('复制直链')}
                    aria-label={t('复制直链')}
                    onClick={() => { void copyOne(url) }}
                  >
                    <Copy aria-hidden />
                  </Button>
                  <Button asChild variant="default" size="icon-sm" title={t('直接下载')}>
                    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={t('直接下载')}>
                      <Download aria-hidden />
                    </a>
                  </Button>
                </div>
              </div>
            )
          })}
        </div>

        <DialogFooter>
          {item.total > 1 ? (
            <Button variant="outline" onClick={() => { void copyAll() }}>
              <Copy aria-hidden />
              {t('复制全部直链')}
            </Button>
          ) : null}
          <Button onClick={onClose}>{t('关闭')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DetailSkeleton({ t }: { t: Translate }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {t('正在加载量化规格…')}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="h-20 rounded-xl" />
        ))}
      </div>
    </div>
  )
}

export function DetailView({
  ctx,
  model,
  mirror,
  onBack
}: {
  ctx: Context
  model: ModelSummary
  mirror: MirrorBase
  onBack: () => void
}) {
  const t = ctx.i18n.t
  const { notify } = ctx
  const language = ctx.i18n.language
  const [tree, setTree] = useState<TreeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [nonce, setNonce] = useState(0)
  const [showOther, setShowOther] = useState(false)
  const [activeItem, setActiveItem] = useState<TreeItem | null>(null)

  const [readmeOpen, setReadmeOpen] = useState(false)
  const [readmeMarkdown, setReadmeMarkdown] = useState('')
  const [readmeLoading, setReadmeLoading] = useState(false)
  const [readmeError, setReadmeError] = useState('')
  const [readmeLoaded, setReadmeLoaded] = useState(false)
  const [readmeNonce, setReadmeNonce] = useState(0)

  const treeSeq = useRef(0)
  const readmeSeq = useRef(0)
  const forceTreeRef = useRef(false)

  useEffect(() => {
    const seq = ++treeSeq.current
    const force = forceTreeRef.current
    forceTreeRef.current = false
    setLoading(true)
    setError('')
    setActiveItem(null)
    void (async () => {
      try {
        const result = await ctx.rpc<TreeResponse>('tree', { repoId: model.id, mirror, force })
        if (seq !== treeSeq.current) return
        setTree(result)
        setLoading(false)
      } catch (err) {
        if (seq !== treeSeq.current) return
        setTree(null)
        setError(errorMessage(err))
        setLoading(false)
      }
    })()
    // ctx 每次渲染都是新对象，不能进依赖；仅仓库/源/刷新变化时重拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.id, mirror, nonce])

  // 切换镜像或模型后 README 需要重新加载
  useEffect(() => {
    setReadmeOpen(false)
    setReadmeLoaded(false)
    setReadmeMarkdown('')
    setReadmeError('')
    setReadmeLoading(false)
    setReadmeNonce(0)
  }, [model.id, mirror])

  useEffect(() => {
    if (!readmeOpen || readmeLoaded) return
    const seq = ++readmeSeq.current
    setReadmeLoading(true)
    setReadmeError('')
    void (async () => {
      try {
        const result = await ctx.rpc<ReadmeResponse>('readme', {
          repoId: model.id,
          mirror,
          force: readmeNonce > 0
        })
        if (seq !== readmeSeq.current) return
        setReadmeMarkdown(result.markdown)
        setReadmeLoaded(true)
        setReadmeLoading(false)
      } catch (err) {
        if (seq !== readmeSeq.current) return
        const message = errorMessage(err)
        setReadmeError(
          message.includes('README') || message.includes('404') ? t('该模型没有 README') : message
        )
        setReadmeLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readmeOpen, readmeLoaded, readmeNonce, model.id, mirror])

  const activeMirror: MirrorBase = tree?.mirror ?? mirror
  const groups = tree ? (showOther ? tree.allGroups : tree.groups) : []

  function retryReadme() {
    setReadmeLoaded(false)
    setReadmeError('')
    setReadmeNonce((value) => value + 1)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-none border-b border-border bg-card/60 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-start gap-3">
          <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 shrink-0">
            <ArrowLeft aria-hidden />
            {t('返回搜索')}
          </Button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 break-all text-base font-semibold text-foreground">
                {model.name}
              </h2>
              {model.params ? <Badge variant="secondary">{model.params}</Badge> : null}
              {model.pipelineTag ? (
                <Badge variant="outline">{pipelineLabel(t, model.pipelineTag)}</Badge>
              ) : null}
              <Badge variant="outline">GGUF</Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="truncate">{model.author || '—'}</span>
              <span className="inline-flex items-center gap-1">
                <Download className="size-3" aria-hidden />
                {humanizeCount(model.downloads)}
              </span>
              <span>♥ {humanizeCount(model.likes)}</span>
              {model.createdAt ? (
                <span>{t('发布于 {date}', { date: formatShortDate(model.createdAt, language) })}</span>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                forceTreeRef.current = true
                setNonce((value) => value + 1)
              }}
              disabled={loading}
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden />
              {t('刷新')}
            </Button>
            <Button asChild variant="outline" size="sm">
              <a
                href={buildRepoPageUrl(activeMirror, model.id)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink aria-hidden />
                {t('访问源地址')}
              </a>
            </Button>
          </div>
        </div>
        {tree?.fallback ? (
          <div className="mt-2 inline-flex items-start gap-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('所选源 {from} 不可用，已改用 {to}', {
              from: mirrorLabel(t, tree.requestedMirror),
              to: mirrorLabel(t, tree.mirror)
            })}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto max-w-6xl space-y-4">
          {readmeOpen ? (
            <div className="rounded-2xl border border-border bg-card p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <FileText className="size-4 text-primary" aria-hidden />
                  {t('模型简介')}
                </div>
                <Button variant="ghost" size="sm" onClick={retryReadme} disabled={readmeLoading}>
                  <RefreshCw className={cn('size-3.5', readmeLoading && 'animate-spin')} aria-hidden />
                  {t('刷新')}
                </Button>
              </div>
              <div className="max-h-[420px] overflow-y-auto pr-1">
                {readmeLoading ? (
                  <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    {t('正在加载简介…')}
                  </div>
                ) : readmeError ? (
                  <div className="py-3 text-sm text-muted-foreground">{readmeError}</div>
                ) : readmeMarkdown ? (
                  <Markdown source={readmeMarkdown} />
                ) : (
                  <div className="py-3 text-sm text-muted-foreground">
                    {t('没有可显示的 README 内容')}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          <section className="rounded-2xl border border-border bg-card/60 p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{t('量化规格')}</h3>
                  {tree ? (
                    <span className="text-xs text-muted-foreground">
                      {t('共 {count} 个文件', { count: tree.fileCount })}
                    </span>
                  ) : null}
                  {tree ? (
                    <Badge variant="outline">{mirrorShortLabel(tree.mirror)}</Badge>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('点击任意规格查看直链与下载选项')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Switch
                    checked={showOther}
                    onCheckedChange={(checked) => setShowOther(Boolean(checked))}
                    size="sm"
                    aria-label={t('显示非 GGUF 文件')}
                  />
                  {t('显示非 GGUF 文件')}
                </label>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReadmeOpen((open) => !open)}
                >
                  {readmeOpen ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
                  {readmeOpen ? t('收起简介') : t('展开简介')}
                </Button>
              </div>
            </div>

            <div className="mt-4">
              {loading ? (
                <DetailSkeleton t={t} />
              ) : error ? (
                <div className="flex flex-col items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
                  <div className="text-sm font-medium text-foreground">{t('加载失败')}</div>
                  <div className="break-words text-xs text-muted-foreground">{error}</div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      forceTreeRef.current = true
                      setNonce((value) => value + 1)
                    }}
                  >
                    <RefreshCw aria-hidden />
                    {t('重试')}
                  </Button>
                </div>
              ) : !tree || tree.allGroups.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                  {t('该仓库没有可下载的文件')}
                </div>
              ) : (
                <div className="space-y-5">
                  {groups.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                      {t('该仓库没有可下载的文件')}
                    </div>
                  ) : (
                    groups.map((group) => (
                      <div key={group.key}>
                        <div className="mb-2 flex items-center gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {groupTitle(t, group)}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {group.items.length}
                          </span>
                          <div className="h-px flex-1 bg-border" />
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                          {group.items.map((item) => (
                            <ItemCard
                              key={item.paths[0] ?? item.label}
                              item={item}
                              t={t}
                              onOpen={() => setActiveItem(item)}
                            />
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      <ItemDialog
        item={activeItem}
        mirror={activeMirror}
        repoId={model.id}
        t={t}
        notify={notify}
        onClose={() => setActiveItem(null)}
      />
    </div>
  )
}
