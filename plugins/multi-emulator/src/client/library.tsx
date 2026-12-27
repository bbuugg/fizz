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
  FolderInput,
  FolderPlus,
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
import { emptyOrganization, groupOptions, moveRomToGroup, type RomGroup, type RomOrganization } from '../groups'
import { buildLibraryTree } from './library-tree'
import { LibraryGroupDialog, LibraryGroupTree, type GroupEditor } from './library-groups'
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
  // 颜色跟行继承（常态次要灰、hover / 选中升到前景色），与会话列表同一口径。
  return <Icon className="size-4 shrink-0" aria-hidden="true" />
}

/** 活动栏侧栏：可分组游戏库、搜索、按平台导入 ROM 与获取 ROM 入口。 */
export function LibrarySidebar({ ctx }: { ctx: Context }) {
  const tr = ctx.i18n.t as Translate
  const [entries, setEntries] = useState<SavedRom[]>([])
  const [organization, setOrganization] = useState<RomOrganization>(emptyOrganization)
  const [groupEditor, setGroupEditor] = useState<GroupEditor | null>(null)
  const [groupBusy, setGroupBusy] = useState(false)
  const groupPending = useRef(false)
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
    if (listBusy.current || groupPending.current || busyId) return
    listBusy.current = true
    setLoading(true)
    setError('')
    try {
      const [items, groups] = await Promise.all([
        ctx.rpc<SavedRom[]>('rom.list'), ctx.rpc<RomOrganization>('rom.groups')
      ])
      if (alive.current) {
        setEntries(items)
        setOrganization(groups)
      }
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
    if (busyId || groupPending.current || listBusy.current) return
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
        setOrganization(current => moveRomToGroup(current, id, null))
        ctx.notify.success(tr('已删除「{name}」', { name: entry.name }))
      }
    } catch {
      if (alive.current) ctx.notify.error(tr('游戏库操作失败，请刷新后重试'))
    } finally {
      if (alive.current) setBusyId(null)
    }
  }

  async function downloadEntry(entry: SavedRom) {
    if (busyId || groupPending.current || listBusy.current) return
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

  async function organize(method: string, payload: unknown): Promise<boolean> {
    if (groupPending.current || listBusy.current || busyId || importing) return false
    groupPending.current = true
    setGroupBusy(true)
    try {
      const next = await ctx.rpc<RomOrganization>(method, payload)
      if (alive.current) setOrganization(next)
      return true
    } catch {
      if (alive.current) ctx.notify.error(tr('游戏库操作失败，请刷新后重试'))
      return false
    } finally {
      groupPending.current = false
      if (alive.current) setGroupBusy(false)
    }
  }

  async function deleteGroup(group: RomGroup) {
    if (!ctx.confirm) return
    const confirmed = await ctx.confirm({
      title: tr('删除分组'),
      description: tr('删除「{name}」分组？游戏和子分组将移到上一级，不会删除 ROM。', { name: group.name }),
      confirmLabel: tr('确认删除'),
      destructive: true
    }).catch(() => false)
    if (confirmed && alive.current) await organize('rom.group.remove', { id: group.id })
  }

  const needle = query.trim().toLowerCase()
  const tree = buildLibraryTree(entries, organization, query, entry => `${entry.name} ${tr(getSystem(entry.system).labelKey)}`)
  const treeEmpty = tree.groups.length === 0 && tree.entries.length === 0
  const actionsDisabled = Boolean(busyId) || groupBusy || loading || importing

  function renderEntry(entry: SavedRom) {
    const busy = busyId === entry.id
    return (
      <div title={entry.name} className="group relative flex min-w-0 items-center overflow-hidden rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground">
        <button type="button" disabled={busy} onClick={() => openGame(entry)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <SystemGlyph system={entry.system} />
          {/* 仅浮层显示时给文字让位；游戏列表只显示名称，不再显示平台和大小。 */}
          <span data-name-text className={`h-5 min-w-0 flex-1 truncate text-[0.84375rem] leading-5 transition-[padding] motion-reduce:transition-none${busy ? ' pe-6' : ' group-hover:pe-24 group-focus-within:pe-24 [@media(hover:none)]:pe-28'}`}>{entry.name}</span>
        </button>
        <div className={`absolute right-0 top-0 flex h-full items-center gap-0.5 rounded-r-md bg-gradient-to-l from-sidebar from-70% to-transparent pl-4 pr-1.5 transition-opacity motion-reduce:transition-none${busy ? '' : ' pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100'}`}>
          {busy ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" title={tr('移入分组')} aria-label={`${tr('移入分组')} ${entry.name}`} disabled={actionsDisabled} className={ROW_ACTION}>
                  <FolderInput className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-72 overflow-y-auto">
                <DropdownMenuLabel>{tr('移入分组')}</DropdownMenuLabel>
                <DropdownMenuItem disabled={!organization.groupByRom[entry.id]} onSelect={() => void organize('rom.move', { id: entry.id, groupId: null })}>{tr('未分组')}</DropdownMenuItem>
                {groupOptions(organization.groups).map(group => <DropdownMenuItem key={group.id} disabled={organization.groupByRom[entry.id] === group.id} onSelect={() => void organize('rom.move', { id: entry.id, groupId: group.id })}>{`${'　'.repeat(group.depth)}${group.name}`}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
            <button type="button" title={tr('下载 ROM')} aria-label={`${tr('下载 ROM')} ${entry.name}`} disabled={actionsDisabled} onClick={() => void downloadEntry(entry)} className={ROW_ACTION}><Download className="size-3.5" /></button>
            <button type="button" title={tr('删除')} aria-label={`${tr('删除')} ${entry.name}`} disabled={actionsDisabled} onClick={() => void removeEntry(entry)} className={`${ROW_ACTION} hover:text-destructive`}><Trash2 className="size-3.5" /></button>
          </>}
        </div>
      </div>
    )
  }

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
          disabled={loading || importing || groupBusy || Boolean(busyId)}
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
              title={tr('添加')}
              aria-label={tr('添加')}
              disabled={actionsDisabled}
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
            <DropdownMenuItem onSelect={() => setGroupEditor({ name: '' })}>
              <FolderPlus className="size-4" />{tr('新建分组')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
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
        ) : (
          <>
            {treeEmpty && <p className="px-2 py-6 text-center text-xs leading-5 text-muted-foreground">
              {needle ? tr('没有匹配的游戏') : tr('还没有保存的游戏，点击 + 导入 ROM。')}
            </p>}
            <LibraryGroupTree
              tree={tree}
              searching={Boolean(needle)}
              organization={organization}
              disabled={actionsDisabled}
              tr={tr}
              renderEntry={renderEntry}
              onNew={parentId => setGroupEditor({ name: '', parentId })}
              onEdit={group => setGroupEditor({ ...group })}
              onDelete={group => void deleteGroup(group)}
              onMove={(id, groupId) => void organize('rom.move', { id, groupId })}
            />
          </>
        )}
      </div>
      <LibraryGroupDialog editor={groupEditor} groups={organization.groups} busy={groupBusy} tr={tr}
        onChange={setGroupEditor} onClose={() => setGroupEditor(null)}
        onSave={() => { if (groupEditor) void organize('rom.group.save', groupEditor).then(ok => { if (ok && alive.current) setGroupEditor(null) }) }}
      />
    </div>
  )
}
