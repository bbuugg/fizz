import { useEffect, useMemo, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { ArrowLeft, Gamepad2, Maximize2, Minimize2, RotateCcw, Search, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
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
      className="group flex min-h-[154px] flex-col rounded-2xl border border-border bg-card p-4 text-left text-card-foreground transition-all hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0"
    >
      <div className="flex w-full items-start justify-between gap-2">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted transition-colors group-hover:bg-primary/10">
          <GameIcon html={game.icon} />
        </span>
        <span className="max-w-[55%] truncate rounded-full border border-border px-2 py-0.5 text-[10px] leading-4 text-muted-foreground">
          {category}
        </span>
      </div>
      <div className="mt-3 min-w-0">
        <div className="truncate text-sm font-semibold text-foreground">{name}</div>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{desc}</p>
      </div>
      <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
        {tags.map((tag) => (
          <span
            key={tag}
            className="rounded-full bg-muted px-2 py-0.5 text-[10px] leading-4 text-muted-foreground"
          >
            {tag}
          </span>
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
      <div className="border-b border-border bg-gradient-to-br from-primary/10 via-background to-background">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-5 sm:px-6 sm:py-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
                <Gamepad2 className="size-6" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                  {tr('经典游戏')}
                </h1>
                <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
                  {tr('共 {count} 款经典小游戏，即点即玩', { count: games.length })}
                </p>
              </div>
            </div>
            <div className="relative w-full sm:w-72">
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
                className="pr-8 pl-8"
              />
              {query ? (
                <button
                  type="button"
                  aria-label={tr('清空搜索')}
                  onClick={() => setQuery('')}
                  className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label={tr('全部')}>
            <button
              type="button"
              role="tab"
              aria-selected={category === 'all'}
              onClick={() => setCategory('all')}
              className={cn(
                'shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors',
                category === 'all'
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {tr('全部')}
            </button>
            {categories.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={category === item}
                onClick={() => setCategory(item)}
                className={cn(
                  'shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs transition-colors',
                  category === item
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                {categoryLabels.get(item)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6 sm:py-5">
        <div className="mb-3 text-xs text-muted-foreground">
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
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-card px-2 py-2 sm:gap-2 sm:px-3">
        <Button variant="ghost" size="sm" className="shrink-0" onClick={onBack}>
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
