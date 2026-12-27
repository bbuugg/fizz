import { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { Button } from '@fizz/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import { SearchField } from '@fizz/ui/search-field'
import {
  Download,
  ExternalLink,
  Gamepad2,
  Loader2,
  Monitor,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  Zap
} from 'lucide-react'
import { openExternal, triggerBlobDownload } from '@fizz/plugin-sdk/utils'
import type { SavedRom, StoredRom } from '../library'
import { ALL_ROM_EXTENSIONS, DEFAULT_SYSTEM, SYSTEMS, getSystem, type SystemId } from '../systems'
import { validateRomFile } from './rom'
import { saveRom } from './upload-rom'
import { downloadSavedRom } from './download'
import type { MessageKey } from './messages'

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

const HEADER_ICON =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [@media(hover:none)]:size-8'

const ROW_ACTION =
  'rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [@media(hover:none)]:p-1.5'

function SystemGlyph({ system }: { system: SystemId }) {
  const kind = getSystem(system).kind
  const Icon = kind === 'dos' ? Monitor : kind === 'flash' ? Zap : kind === 'j2me' ? Smartphone : Gamepad2
  return <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
}

/** 活动栏侧栏：已添加的游戏列表、搜索、按平台导入 ROM 与获取 ROM 入口。 */
export function LibrarySidebar({ ctx }: { ctx: Context }) {
  const tr = ctx.i18n.t as Translate
  const [entries, setEntries] = useState<SavedRom[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const alive = useRef(true)
  const listBusy = useRef(false)
  const uploadToken = useRef(0)
  const uploadSystemRef = useRef<SystemId>(DEFAULT_SYSTEM)
  const inputRef = useRef<HTMLInputElement>(null)

  async function refresh() {
    if (listBusy.current) return
    listBusy.current = true
    setLoading(true)
    setError('')
    try {
      const items = await ctx.rpc<SavedRom[]>('rom.list')
      if (alive.current) setEntries(items)
    } catch {
      if (alive.current) setError(tr('游戏库加载失败，请重试'))
    } finally {
      listBusy.current = false
      if (alive.current) setLoading(false)
    }
  }

  useEffect(() => {
    alive.current = true
    void refresh()
    return () => {
      alive.current = false
      uploadToken.current++
    }
    // ctx 是渲染快照，不放入依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function openGame(entry: SavedRom) {
    ctx.openView({
      surfaceId: 'game',
      params: { gameId: entry.id },
      label: entry.name,
      title: entry.name
    })
  }

  async function importFile(file: File) {
    if (importing) return
    const system = uploadSystemRef.current
    const problem = validateRomFile(file, system)
    if (problem) {
      ctx.notify.error(tr(problem))
      return
    }
    const token = ++uploadToken.current
    setImporting(true)
    try {
      let bytes: ArrayBuffer
      try {
        bytes = await file.arrayBuffer()
      } catch {
        if (token === uploadToken.current) ctx.notify.error(tr('读取 ROM 失败'))
        return
      }
      if (token !== uploadToken.current) return
      let saved: SavedRom
      try {
        saved = await saveRom(ctx.rpc, { name: file.name, bytes, system }, () => token === uploadToken.current)
      } catch {
        if (token === uploadToken.current) ctx.notify.error(tr('ROM 保存失败（库满或网络异常），请稍后重试。'))
        return
      }
      if (token !== uploadToken.current) return
      ctx.notify.success(tr('ROM 已保存到游戏库'))
      setEntries((current) => [saved, ...current.filter((item) => item.id !== saved.id)])
      openGame(saved)
    } finally {
      if (token === uploadToken.current) setImporting(false)
    }
  }

  function pickRom(system: SystemId) {
    if (importing) return
    uploadSystemRef.current = system
    inputRef.current?.click()
  }

  async function removeEntry(entry: SavedRom) {
    if (busyId) return
    let confirmed = true
    if (ctx.confirm) {
      try {
        confirmed = await ctx.confirm({
          title: tr('删除游戏'),
          description: tr('仅删除服务端 ROM，不会删除浏览器中的进度存档。确认删除？'),
          confirmLabel: tr('确认删除'),
          destructive: true
        })
      } catch {
        confirmed = false
      }
    }
    if (!confirmed || !alive.current) return
    const id = entry.id
    setBusyId(id)
    try {
      await ctx.rpc('rom.remove', { id })
      if (alive.current) {
        setEntries((current) => current.filter((item) => item.id !== id))
        ctx.notify.success(tr('已删除「{name}」', { name: entry.name }))
      }
    } catch {
      if (alive.current) ctx.notify.error(tr('游戏库操作失败，请刷新后重试'))
    } finally {
      if (alive.current) setBusyId(null)
    }
  }

  async function downloadEntry(entry: SavedRom) {
    if (busyId) return
    const id = entry.id
    setBusyId(id)
    try {
      const stored = await ctx.rpc<StoredRom>('rom.load', { id })
      if (alive.current) {
        downloadSavedRom(stored, triggerBlobDownload)
        ctx.notify.success(tr('已发起 ROM 下载'))
      }
    } catch {
      if (alive.current) ctx.notify.error(tr('游戏库操作失败，请刷新后重试'))
    } finally {
      if (alive.current) setBusyId(null)
    }
  }

  async function visit(url: string) {
    try {
      const result = await openExternal(url)
      if (!result.ok) ctx.notify.error(tr('打开链接失败'))
    } catch {
      ctx.notify.error(tr('打开链接失败'))
    }
  }

  const needle = query.trim().toLowerCase()
  const visible = entries.filter(
    (entry) =>
      !needle ||
      entry.name.toLowerCase().includes(needle) ||
      tr(getSystem(entry.system).labelKey).toLowerCase().includes(needle)
  )

  return (
    <div className="flex h-full min-h-0 flex-col px-2 pb-2">
      <div className="mb-1 flex h-9 shrink-0 items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <SearchField size="xs" className="px-0 py-0">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tr('搜索游戏')}
              aria-label={tr('搜索游戏')}
            />
          </SearchField>
        </div>
        <button
          type="button"
          title={tr('刷新')}
          aria-label={tr('刷新')}
          disabled={loading || importing}
          onClick={() => void refresh()}
          className={HEADER_ICON}
        >
          {loading ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
          )}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={tr('导入 ROM')}
              aria-label={tr('导入 ROM')}
              disabled={importing}
              className={HEADER_ICON}
            >
              {importing ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin" />
              ) : (
                <Plus className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>{tr('选择平台')}</DropdownMenuLabel>
            {SYSTEMS.map((def) => (
              <DropdownMenuItem key={def.id} onSelect={() => pickRom(def.id)}>
                <span>{tr(def.labelKey)}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ExternalLink className="size-4" />
                <span>{tr('获取游戏 ROM')}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60">
                <DropdownMenuItem onSelect={() => void visit('https://itch.io/games/tag-nes')}>
                  <span>itch.io — {tr('NES 游戏分类')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void visit('https://morphcatgames.itch.io/')}>
                  <span>{tr('Morphcat Games 官方页面')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void visit('https://www.fcnesyouxi.top/')}>
                  <span>fcnesyouxi.top</span>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ALL_ROM_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void importFile(file)
        }}
      />

      <div className="min-h-0 flex-1 overflow-auto no-scrollbar">
        {error ? (
          <div className="flex flex-col gap-2 px-2 py-3">
            <p className="text-xs text-destructive">{error}</p>
            <Button variant="outline" size="sm" className="h-7 self-start text-xs" onClick={() => void refresh()}>
              {tr('重试')}
            </Button>
          </div>
        ) : loading && entries.length === 0 ? (
          <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            {tr('正在处理…')}
          </div>
        ) : visible.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
            {needle ? tr('没有匹配的游戏') : tr('还没有保存的游戏，点击 + 导入 ROM。')}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {visible.map((entry) => {
              const busy = busyId === entry.id
              return (
                <div
                  key={entry.id}
                  role="button"
                  tabIndex={0}
                  title={entry.name}
                  onClick={() => {
                    if (!busy) openGame(entry)
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      if (!busy) openGame(entry)
                    }
                  }}
                  className="group flex min-w-0 cursor-pointer items-center gap-3 rounded-md border border-border/60 bg-card px-3 py-2.5 transition-colors hover:bg-primary-soft/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/40">
                    <SystemGlyph system={entry.system} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-foreground">{entry.name}</div>
                    <div className="truncate text-[0.625rem] text-muted-foreground">
                      {tr(getSystem(entry.system).labelKey)} · {(entry.size / 1024 / 1024).toFixed(2)} MiB
                    </div>
                  </div>
                  {busy ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                  ) : (
                    <div
                      className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <button
                        type="button"
                        title={tr('下载 ROM')}
                        aria-label={`${tr('下载 ROM')} ${entry.name}`}
                        disabled={Boolean(busyId)}
                        onClick={() => void downloadEntry(entry)}
                        className={ROW_ACTION}
                      >
                        <Download className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        title={tr('删除')}
                        aria-label={`${tr('删除')} ${entry.name}`}
                        disabled={Boolean(busyId)}
                        onClick={() => void removeEntry(entry)}
                        className={`${ROW_ACTION} hover:text-destructive`}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
