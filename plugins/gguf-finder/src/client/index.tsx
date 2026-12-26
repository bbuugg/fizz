import { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import {
  AlertTriangle,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  Loader2,
  RefreshCw,
  Search,
  X
} from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Skeleton } from '@fizz/ui/skeleton'
import { cn } from '@fizz/plugin-sdk/utils'
import { formatShortDate, humanizeCount } from '../shared/format'
import {
  MIRROR_BASES,
  PAGE_SIZE,
  type MirrorBase,
  type ModelSummary,
  type SearchResponse,
  type SortKey
} from '../shared/types'
import { DetailView } from './detail'
import { mirrorLabel, mirrorShortLabel, pipelineLabel } from './helpers'
import { messages } from './messages'
import './gguf.css'

export { messages }

type Translate = (key: string, vars?: Record<string, string | number>) => string

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'trendingScore', label: '热度' },
  { value: 'downloads', label: '下载最多' },
  { value: 'likes', label: '点赞最多' },
  { value: 'lastModified', label: '最近更新' },
  { value: 'createdAt', label: '最新发布' }
]

const PIPELINE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'text-generation', label: '文本生成' },
  { value: 'image-text-to-text', label: '图文问答' },
  { value: 'any-to-any', label: '任意转任意' },
  { value: 'image-to-text', label: '看图生文' },
  { value: 'text-to-image', label: '文生图' },
  { value: 'image-to-image', label: '图生图' },
  { value: 'text-to-video', label: '文生视频' },
  { value: 'text-to-speech', label: '语音合成' },
  { value: 'automatic-speech-recognition', label: '语音识别' },
  { value: 'feature-extraction', label: '文本向量' }
]

const QUICK_KEYWORDS = ['Qwen', 'Llama', 'DeepSeek', 'Gemma', 'Mistral', 'Phi']

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return '未知错误'
}

function ModelCard({
  model,
  t,
  language,
  onOpen
}: {
  model: ModelSummary
  t: Translate
  language: 'zh' | 'en'
  onOpen: () => void
}) {
  const date = formatShortDate(model.createdAt, language)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex min-w-0 flex-col rounded-2xl border border-border bg-card p-4 text-left transition-all hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex w-full items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-xs text-muted-foreground">{model.author || '—'}</div>
          <div className="mt-0.5 line-clamp-2 break-words text-sm font-semibold text-foreground">
            {model.name}
          </div>
        </div>
        {model.params ? (
          <Badge variant="secondary" className="shrink-0 font-mono">
            {model.params}
          </Badge>
        ) : null}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {model.pipelineTag ? (
          <Badge variant="outline">{pipelineLabel(t, model.pipelineTag)}</Badge>
        ) : null}
        <Badge variant="outline">GGUF</Badge>
      </div>
      <div className="mt-3 flex w-full items-center gap-3 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1" title={t('下载量')}>
          <Download className="size-3" aria-hidden />
          {humanizeCount(model.downloads)}
        </span>
        <span className="inline-flex items-center gap-1" title={t('点赞')}>
          <Heart className="size-3" aria-hidden />
          {humanizeCount(model.likes)}
        </span>
        {date ? (
          <span className="ml-auto truncate" title={t('发布于 {date}', { date })}>
            {date}
          </span>
        ) : null}
      </div>
    </button>
  )
}

function SearchSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="rounded-2xl border border-border bg-card p-4">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-2 h-4 w-3/4" />
          <Skeleton className="mt-2 h-4 w-1/2" />
          <div className="mt-3 flex gap-2">
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-5 w-12 rounded-full" />
          </div>
          <Skeleton className="mt-3 h-3 w-full" />
        </div>
      ))}
    </div>
  )
}

function SearchView({
  ctx,
  onOpenModel
}: {
  ctx: Context
  onOpenModel: (model: ModelSummary, mirror: MirrorBase) => void
}) {
  const t = ctx.i18n.t
  const language = ctx.i18n.language
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('trendingScore')
  const [pipelineTag, setPipelineTag] = useState('')
  const [mirror, setMirror] = useState<MirrorBase>('https://hf-mirror.com')
  const [cursors, setCursors] = useState<string[]>([''])
  const [response, setResponse] = useState<SearchResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const seq = useRef(0)

  async function load(args: {
    query: string
    sort: SortKey
    pipelineTag: string
    mirror: MirrorBase
    cursors: string[]
  }) {
    const current = ++seq.current
    setLoading(true)
    setError('')
    try {
      const cursor = args.cursors[args.cursors.length - 1] ?? ''
      const result = await ctx.rpc<SearchResponse>('search', {
        query: args.query,
        sort: args.sort,
        pipelineTag: args.pipelineTag,
        mirror: args.mirror,
        cursor,
        limit: PAGE_SIZE
      })
      if (current !== seq.current) return
      setResponse(result)
      setLoading(false)
    } catch (err) {
      if (current !== seq.current) return
      setError(errorMessage(err))
      setLoading(false)
    }
  }

  useEffect(() => {
    void load({
      query: '',
      sort: 'trendingScore',
      pipelineTag: '',
      mirror: 'https://hf-mirror.com',
      cursors: ['']
    })
    // ctx 每次渲染都是新对象，不列入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function submitSearch(nextQuery = draft.trim()) {
    const nextCursors = ['']
    setDraft(nextQuery)
    setQuery(nextQuery)
    setCursors(nextCursors)
    void load({ query: nextQuery, sort, pipelineTag, mirror, cursors: nextCursors })
  }

  function clearSearch() {
    if (!draft && !query) return
    submitSearch('')
  }

  function changeSort(next: SortKey) {
    if (next === sort) return
    const nextCursors = ['']
    setSort(next)
    setCursors(nextCursors)
    void load({ query, sort: next, pipelineTag, mirror, cursors: nextCursors })
  }

  function changePipeline(next: string) {
    const value = next === '__all' ? '' : next
    if (value === pipelineTag) return
    const nextCursors = ['']
    setPipelineTag(value)
    setCursors(nextCursors)
    void load({ query, sort, pipelineTag: value, mirror, cursors: nextCursors })
  }

  function changeMirror(next: MirrorBase) {
    if (next === mirror) return
    const nextCursors = ['']
    setMirror(next)
    setCursors(nextCursors)
    void load({ query, sort, pipelineTag, mirror: next, cursors: nextCursors })
  }

  function goNext() {
    if (!response?.nextCursor || loading) return
    const nextCursors = [...cursors, response.nextCursor]
    setCursors(nextCursors)
    void load({ query, sort, pipelineTag, mirror, cursors: nextCursors })
  }

  function goPrev() {
    if (cursors.length <= 1 || loading) return
    const nextCursors = cursors.slice(0, -1)
    setCursors(nextCursors)
    void load({ query, sort, pipelineTag, mirror, cursors: nextCursors })
  }

  const page = cursors.length

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background text-foreground">
      <header className="flex-none border-b border-border bg-card/60 px-3 py-3 sm:px-6 sm:py-4">
        <div className="mx-auto max-w-6xl space-y-2.5 sm:space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 sm:items-start sm:gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:size-10 sm:rounded-xl">
                <Boxes className="size-4 sm:size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold text-foreground sm:text-base">
                  {t('GGUF 下载')}
                </h1>
                <p className="mt-0.5 hidden text-xs leading-relaxed text-muted-foreground sm:block">
                  {t('搜索 Hugging Face 生态的 GGUF 量化模型，按量化规格获取多源直链')}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden text-xs text-muted-foreground sm:inline">{t('下载源')}</span>
              <Select value={mirror} onValueChange={(value) => changeMirror(value as MirrorBase)}>
                <SelectTrigger
                  variant="muted"
                  className="h-8 w-36 text-xs sm:w-44"
                  aria-label={t('下载源')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MIRROR_BASES.map((base) => (
                    <SelectItem key={base} value={base}>
                      {mirrorLabel(t, base)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                variant="muted"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    submitSearch()
                  }
                }}
                placeholder={t('搜索 GGUF 模型，如 Qwen3、DeepSeek、Llama…')}
                aria-label={t('搜索')}
                className="h-9 pl-8 pr-8 text-sm sm:h-10 sm:pl-9"
              />
              {draft ? (
                <button
                  type="button"
                  onClick={() => setDraft('')}
                  aria-label={t('清空搜索')}
                  title={t('清空搜索')}
                  className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </div>
            <Button
              onClick={() => submitSearch()}
              disabled={loading}
              aria-label={t('搜索')}
              title={t('搜索')}
              className="h-9 shrink-0 px-2.5 sm:h-10 sm:px-4"
            >
              <Search aria-hidden />
              <span className="hidden sm:inline">{t('搜索')}</span>
            </Button>
          </div>

          <div className="flex items-center gap-2 sm:flex-wrap sm:gap-x-4">
            {/* 手机：排序与任务类型并排两个下拉，占一行 */}
            <div className="grid w-full grid-cols-2 gap-1.5 sm:hidden">
              <Select value={sort} onValueChange={(value) => changeSort(value as SortKey)}>
                <SelectTrigger variant="muted" className="h-8 w-full text-xs" aria-label={t('排序')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={pipelineTag || '__all'} onValueChange={changePipeline}>
                <SelectTrigger variant="muted" className="h-8 w-full text-xs" aria-label={t('任务类型')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all">{t('全部')}</SelectItem>
                  {PIPELINE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* 桌面：排序按钮组 + 任务类型下拉 */}
            <div className="hidden flex-wrap items-center gap-1 sm:flex">
              {SORT_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  variant={sort === option.value ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={sort === option.value}
                  onClick={() => changeSort(option.value)}
                >
                  {t(option.label)}
                </Button>
              ))}
            </div>
            <div className="hidden items-center gap-2 sm:flex">
              <span className="text-xs text-muted-foreground">{t('任务类型')}</span>
              <Select value={pipelineTag || '__all'} onValueChange={changePipeline}>
                <SelectTrigger variant="muted" className="h-8 w-40 text-xs" aria-label={t('任务类型')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all">{t('全部')}</SelectItem>
                  {PIPELINE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="gg-scroll-x flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="mr-0.5 shrink-0 text-xs text-muted-foreground">{t('热门搜索')}</span>
            {QUICK_KEYWORDS.map((keyword) => (
              <button
                key={keyword}
                type="button"
                onClick={() => submitSearch(keyword)}
                className="shrink-0 rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/45 hover:text-foreground"
              >
                {keyword}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto max-w-6xl space-y-4">
          {response && !error ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{t('共找到 {count} 个模型', { count: response.models.length })}</span>
              <span>·</span>
              <span>{t('列表来自 {source}', { source: mirrorShortLabel(response.source) })}</span>
              {response.fallback ? (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="size-3.5" aria-hidden />
                    {t('已自动从 {from} 切换到 {to} 获取列表', {
                      from: mirrorLabel(t, response.requestedMirror),
                      to: mirrorLabel(t, response.source)
                    })}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}

          {loading ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
                {t('正在搜索 GGUF 模型…')}
              </div>
              <SearchSkeleton />
            </div>
          ) : error ? (
            <div className="flex flex-col items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-5">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <AlertTriangle className="size-4 text-destructive" aria-hidden />
                {t('搜索失败')}
              </div>
              <div className="break-words text-xs text-muted-foreground">{error}</div>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void load({ query, sort, pipelineTag, mirror, cursors })
                }
              >
                <RefreshCw aria-hidden />
                {t('重试')}
              </Button>
            </div>
          ) : !response || response.models.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-6 py-16 text-center">
              <Search className="size-6 text-muted-foreground" aria-hidden />
              <div className="text-sm font-medium text-foreground">{t('未找到相关模型')}</div>
              <div className="text-xs text-muted-foreground">{t('换个关键词或任务类型试试')}</div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {response.models.map((model) => (
                  <ModelCard
                    key={model.id}
                    model={model}
                    t={t}
                    language={language}
                    onOpen={() => onOpenModel(model, mirror)}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between gap-3 pt-1 pb-2">
                <Button variant="outline" size="sm" onClick={goPrev} disabled={cursors.length <= 1 || loading}>
                  <ChevronLeft aria-hidden />
                  {t('上一页')}
                </Button>
                <span className="text-xs text-muted-foreground">{t('第 {page} 页', { page })}</span>
                <Button variant="outline" size="sm" onClick={goNext} disabled={!response.nextCursor || loading}>
                  {t('下一页')}
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function App({ ctx }: { ctx: Context }) {
  const [detail, setDetail] = useState<{ model: ModelSummary; mirror: MirrorBase } | null>(null)
  const t = ctx.i18n.t

  useEffect(() => {
    ctx.setTitle?.(t('GGUF 下载'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (detail) {
    return (
      <DetailView
        ctx={ctx}
        model={detail.model}
        mirror={detail.mirror}
        onBack={() => setDetail(null)}
      />
    )
  }
  return (
    <SearchView
      ctx={ctx}
      onOpenModel={(model, mirror) => setDetail({ model, mirror })}
    />
  )
}

export function render(surfaceId: string, ctx: Context) {
  if (surfaceId !== 'main') return null
  return <App ctx={ctx} />
}
