import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { ArrowLeft, Gamepad2, Maximize2, Minimize2, RotateCcw, Search, X } from 'lucide-react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { cn } from '@fizz/plugin-sdk/utils'
import { categories, games, type GameEntry } from '../catalog'
import { messages, type MessageKey } from './messages'
import './classic-games.css'

export { messages }

type Language = 'zh' | 'en'
type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

function GameIcon({ html, className }: { html: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('cg-icon', className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function GameCard({
  game,
  language,
  tr,
  onPlay
}: {
  game: GameEntry
  language: Language
  tr: Translate
  onPlay: (game: GameEntry) => void
}) {
  const name = language === 'en' ? game.enName : game.name
  const desc = language === 'en' ? game.enDesc : game.desc
  const category = language === 'en' ? game.enCategory : game.category
  const tags = language === 'en' ? game.enTags : game.tags
  return (
    <button
      type="button"
      aria-label={tr('开始游戏：{name}', { name })}
      onClick={() => onPlay(game)}
      className="group flex min-h-[144px] min-w-0 flex-col rounded-2xl border border-border bg-card p-3 text-left text-card-foreground transition-all hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 sm:min-h-[154px] sm:p-4"
    >
      <div className="flex w-full items-start justify-between gap-2">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted transition-colors group-hover:bg-primary/10 sm:size-11">
          <GameIcon html={game.icon} />
        </span>
        <Badge variant="outline" className="max-w-[55%] truncate px-2 py-0 text-[10px] font-normal text-muted-foreground">
          {category}
        </Badge>
      </div>
      <div className="mt-2.5 min-w-0 sm:mt-3">
        <div className="truncate text-sm font-semibold text-foreground">{name}</div>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{desc}</p>
      </div>
      <div className="mt-auto flex flex-wrap gap-1.5 pt-2.5 sm:pt-3">
        {tags.map((tag) => (
          <Badge key={tag} variant="secondary" className="px-2 py-0 text-[10px] font-normal">
            {tag}
          </Badge>
        ))}
      </div>
    </button>
  )
}

function GameLibrary({
  language,
  tr,
  onPlay
}: {
  language: Language
  tr: Translate
  onPlay: (game: GameEntry) => void
}) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const categoryLabels = useMemo(
    () => new Map(games.map((game) => [game.category, language === 'en' ? game.enCategory : game.category])),
    [language]
  )
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return games.filter((game) => {
      if (category !== 'all' && game.category !== category) return false
      if (!keyword) return true
      const haystack = [
        game.name,
        game.enName,
        game.desc,
        game.enDesc,
        game.category,
        game.enCategory,
        ...game.tags,
        ...game.enTags
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(keyword)
    })
  }, [query, category])

  return (
    <div className="cg-library">
      <div className="border-b border-border bg-card/60">
        <div className="mx-auto max-w-6xl space-y-2.5 px-3 py-3 sm:space-y-3 sm:px-6 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary sm:size-10 sm:rounded-xl">
                <Gamepad2 className="size-4 sm:size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold tracking-tight text-foreground sm:text-base">
                  {tr('经典游戏')}
                </h1>
                <p className="mt-0.5 hidden text-xs text-muted-foreground sm:block">
                  {tr('共 {count} 款经典小游戏，即点即玩', { count: games.length })}
                </p>
              </div>
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                variant="muted"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr('搜索游戏名称、玩法或标签')}
                aria-label={tr('搜索游戏名称、玩法或标签')}
                className="h-9 pr-8 pl-8 text-sm"
              />
              {query ? (
                <button
                  type="button"
                  aria-label={tr('清空搜索')}
                  title={tr('清空搜索')}
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-1 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background/70 hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <Tabs value={category} onValueChange={setCategory} className="gap-0">
            <div className="cg-scroll-x -mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
              <TabsList className="w-max" aria-label={tr('游戏分类')}>
                <TabsTrigger value="all" className="flex-none px-2.5 text-xs">
                  {tr('全部')}
                </TabsTrigger>
                {categories.map((item) => (
                  <TabsTrigger key={item} value={item} className="flex-none px-2.5 text-xs">
                    {categoryLabels.get(item)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
          </Tabs>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-3 py-3 sm:px-6 sm:py-5">
        <div className="mb-2.5 text-xs text-muted-foreground sm:mb-3">
          {tr('找到 {count} 款游戏', { count: filtered.length })}
        </div>
        {filtered.length > 0 ? (
          <div className="cg-grid">
            {filtered.map((game) => (
              <GameCard key={game.id} game={game} language={language} tr={tr} onPlay={onPlay} />
            ))}
          </div>
        ) : (
          <div className="flex min-h-56 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border bg-muted/30 px-6 text-center">
            <p className="text-sm font-medium text-foreground">{tr('没有找到匹配的游戏')}</p>
            <p className="text-xs text-muted-foreground">{tr('试试其他关键词或切换分类')}</p>
          </div>
        )}
      </div>
    </div>
  )
}

function GamePlayer({
  game,
  language,
  tr,
  notify,
  onBack
}: {
  game: GameEntry
  language: Language
  tr: Translate
  notify: Context['notify']
  onBack: () => void
}) {
  const playerRef = useRef<HTMLDivElement>(null)
  const [replay, setReplay] = useState(0)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const name = language === 'en' ? game.enName : game.name
  const desc = language === 'en' ? game.enDesc : game.desc
  const category = language === 'en' ? game.enCategory : game.category

  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement === playerRef.current)
    document.addEventListener('fullscreenchange', update)
    update()
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  const toggleFullscreen = async () => {
    const node = playerRef.current
    if (!node) return
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await node.requestFullscreen()
    } catch {
      notify.error(tr('全屏失败'))
    }
  }

  return (
    <div ref={playerRef} className="cg-player flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-card/60 px-2 py-2 sm:gap-2 sm:px-3">
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          aria-label={tr('返回游戏厅')}
          title={tr('返回游戏厅')}
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          <span className="hidden sm:inline">{tr('返回游戏厅')}</span>
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="hidden size-8 shrink-0 items-center justify-center rounded-lg bg-muted sm:flex">
            <GameIcon html={game.icon} className="scale-90" />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-foreground">{name}</div>
            <div className="hidden truncate text-[11px] text-muted-foreground sm:block">
              {category} · {desc}
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          title={tr('重新开始')}
          aria-label={tr('重新开始')}
          onClick={() => setReplay((value) => value + 1)}
        >
          <RotateCcw aria-hidden="true" />
          <span className="hidden md:inline">{tr('重新开始')}</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          title={isFullscreen ? tr('退出全屏') : tr('全屏')}
          aria-label={isFullscreen ? tr('退出全屏') : tr('全屏')}
          onClick={() => void toggleFullscreen()}
        >
          {isFullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          <span className="hidden md:inline">{isFullscreen ? tr('退出全屏') : tr('全屏')}</span>
        </Button>
      </div>
      <div className="cg-stage">
        <iframe
          key={`${game.id}:${replay}`}
          title={name}
          srcDoc={game.html}
          sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-downloads"
          allow="autoplay; fullscreen; gamepad"
          allowFullScreen
          onLoad={(event) => event.currentTarget.focus()}
        />
      </div>
    </div>
  )
}

function ClassicGames({ ctx }: { ctx: Context }) {
  const [active, setActive] = useState<GameEntry | null>(null)
  const language: Language = ctx.i18n.language === 'en' ? 'en' : 'zh'
  const tr = ctx.i18n.t as Translate
  return (
    <div className="cg-root">
      {active ? (
        <GamePlayer
          game={active}
          language={language}
          tr={tr}
          notify={ctx.notify}
          onBack={() => setActive(null)}
        />
      ) : (
        <GameLibrary language={language} tr={tr} onPlay={setActive} />
      )}
    </div>
  )
}

export function render(surfaceId: string, ctx: Context) {
  return surfaceId === 'main' ? <ClassicGames ctx={ctx} /> : null
}
