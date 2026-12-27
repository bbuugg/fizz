/** 通用命令面板外壳：只认识模块、命令、Provider 和页面，不导入任何业务模块。 */
import { defaultFilter } from 'cmdk'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { CommandDialog, CommandEmpty, CommandFooter, CommandFooterHint, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@fizz/ui/command'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { CommandPaletteEntry } from '@fizz/agent-kit/shared/lib/command-palette'
import { prunePaletteCache, retainPaletteStack, scopedPaletteProviderKey, type PaletteActions, type PaletteContribution, type PalettePageProps, type PaletteRegistry, type PaletteRegistration } from '@fizz/agent-kit/shared/lib/palette-modules'
import { type PaletteProvider, type PaletteResultCache } from '@fizz/agent-kit/shared/lib/palette-data'
import { PaletteProviderResults } from './PaletteProviderResults'

type Saved = { query: string; selection: string; scrollTop: number }
type Frame = ({ kind: 'root' } | { kind: 'page'; moduleId: string; pageId: string; params?: unknown; owner: object } |
  { kind: 'provider'; providerKey: string; path: string[]; title: string; owner: object }) & { saved?: Saved }
const ROOT: Frame = { kind: 'root' }
const LIST_CLASS = 'min-h-0 max-h-[min(24rem,calc(85dvh_-_7rem))] flex-1'

export interface CommandPaletteProps<C> {
  registry: PaletteRegistry<C>
  context: C
  open: boolean
  onOpenChange: (open: boolean) => void
  initialPage?: CommandPaletteEntry
  compact?: boolean
  onError?: (error: unknown) => void
}
export function CommandPalette<C>({ registry, context, open, onOpenChange, initialPage = 'root', compact = false, onError }: CommandPaletteProps<C>) {
  const t = useT()
  const registrations = useSyncExternalStore(registry.subscribe, registry.getSnapshot, registry.getSnapshot)
  const currentRegistry = useRef(registry)
  currentRegistry.current = registry
  const initialStack = (): Frame[] => {
    if (initialPage === 'root') return [ROOT]
    const entry = registry.getSnapshot().find(module => module.id === initialPage.moduleId)
    return entry ? [ROOT, { kind: 'page', ...initialPage, owner: entry.token }] : [ROOT]
  }
  const [stack, setStack] = useState<Frame[]>(initialStack)
  const [keyword, setKeyword] = useState('')
  const [rootQuery, setRootQuery] = useState('')
  const [selection, setSelection] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const pendingRestore = useRef<Saved | undefined>(undefined)
  const pendingQueryReset = useRef(false)
  const resultCache = useRef<PaletteResultCache>(new Map())
  const resolved = useRef<Array<{ registration: PaletteRegistration<C>; contribution: PaletteContribution }>>([])
  const currentFrame = useRef<Frame>(ROOT)
  const openRef = useRef(open)
  openRef.current = open
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setStack(initialStack()); setKeyword(''); setRootQuery(''); setSelection('')
      pendingRestore.current = undefined; pendingQueryReset.current = false; resultCache.current.clear()
    }
    wasOpen.current = open
    // 初始入口只在打开时使用，业务上下文变化不重置导航。
  }, [open, initialPage, registry])

  const changeQuery = (value: string, root = false) => {
    pendingRestore.current = undefined
    pendingQueryReset.current = true
    setSelection('')
    if (listRef.current) listRef.current.scrollTop = 0
    if (root) setRootQuery(value)
    else setKeyword(value)
  }
  const restore = (previous: Frame) => {
    pendingQueryReset.current = false
    const saved = previous.saved ?? { query: '', selection: '', scrollTop: 0 }
    pendingRestore.current = saved
    setKeyword(previous.kind === 'root' ? '' : saved.query)
    if (previous.kind === 'root') setRootQuery(saved.query)
    setSelection(saved.selection)
  }
  const push = (next: Frame, query = '') => {
    const page = currentFrame.current
    const saved = { query: page.kind === 'root' ? rootQuery : keyword, selection, scrollTop: listRef.current?.scrollTop ?? 0 }
    pendingQueryReset.current = false
    pendingRestore.current = undefined; setKeyword(query); setSelection('')
    setStack(previous => [...previous.slice(0, -1), { ...previous[previous.length - 1]!, saved }, next])
  }
  const back = () => {
    if (stack.length <= 1) return
    restore(stack[stack.length - 2]!); setStack(previous => previous.slice(0, -1))
  }
  const perform = (action: () => void | Promise<void>) => {
    try { return Promise.resolve(action()).catch(error => onError?.(error)) }
    catch (error) { onError?.(error); return undefined }
  }
  const actionsFor = (registration: PaletteRegistration<C>): PaletteActions => {
    const available = () => alive.current && openRef.current && currentRegistry.current === registry && !registration.signal.aborted
    return {
      signal: registration.signal,
      query: rootQuery,
      push: (pageId, params, query) => {
        if (!available()) return
        const latest = resolved.current.find(entry => entry.registration.token === registration.token)
        if (!latest?.contribution.page?.(pageId, params)) return
        push({ kind: 'page', moduleId: registration.id, pageId, params, owner: registration.token }, query)
      },
      back: () => { if (available()) back() },
      close: () => { if (available()) onOpenChange(false) },
      run: action => { if (available()) { onOpenChange(false); void perform(action) } },
    }
  }
  resolved.current = [...registrations].sort((a, b) => (a.module.order ?? 0) - (b.module.order ?? 0))
    .map(registration => ({ registration, contribution: registration.module.resolve(context, actionsFor(registration)) }))
  const providers: PaletteProvider[] = resolved.current.flatMap(({ registration, contribution }) => (contribution.providers ?? []).map(provider => {
    const key = scopedPaletteProviderKey(registration, provider)
    const latest = () => currentRegistry.current === registry && !registration.signal.aborted
      ? resolved.current.find(entry => entry.registration.token === registration.token)?.contribution.providers?.find(entry => scopedPaletteProviderKey(registration, entry) === key) : undefined
    return { ...provider, key, lifetime: registration.signal,
      execute: item => { if (alive.current && openRef.current) return perform(() => latest()?.execute(item)) },
      ...(provider.enter ? { enter: () => { if (alive.current && openRef.current) void perform(() => latest()?.enter?.()) } } : {}),
    }
  }))
  const providerOwners = new Map(resolved.current.flatMap(({ registration, contribution }) =>
    (contribution.providers ?? []).map(provider => [scopedPaletteProviderKey(registration, provider), registration.token] as const)))
  const available = (frame: Frame): boolean => {
    if (frame.kind === 'root') return true
    if (frame.kind === 'page') return !!resolved.current.find(entry => entry.registration.token === frame.owner)?.contribution.page?.(frame.pageId, frame.params)
    const source = providers.find(provider => provider.key === frame.providerKey)
    if (!source || providerOwners.get(frame.providerKey) !== frame.owner) return false
    // 动态源的目录只能由服务端判断；静态源则必须仍存在完整祖先路径。
    if (source.load) return true
    let nodes = source.definition.items ?? []
    for (const part of frame.path) {
      const node = nodes.find(item => item.id === part && item.kind === 'page')
      if (!node) return false
      nodes = node.children ?? []
    }
    return true
  }
  const retained = retainPaletteStack(stack, available)
  const page = retained[retained.length - 1] ?? ROOT
  currentFrame.current = page
  const invalid = retained.length !== stack.length
  useEffect(() => {
    if (!invalid) return
    restore(page); setStack(retained)
  }, [invalid, page, stack])
  const providerKeys = JSON.stringify(providers.map(provider => provider.key))
  useEffect(() => { prunePaletteCache(resultCache.current, new Set(JSON.parse(providerKeys) as string[])) }, [providerKeys])
  const currentProvider = page.kind === 'provider' ? providers.find(provider => provider.key === page.providerKey) : undefined
  const custom = page.kind === 'page' ? resolved.current.find(entry => entry.registration.token === page.owner) : undefined
  const customPage = page.kind === 'page' ? custom?.contribution.page?.(page.pageId, page.params) : undefined
  const onPage = (provider: PaletteProvider, path: string[], title: string) => {
    if (!alive.current || !openRef.current || currentRegistry.current !== registry || provider.lifetime?.aborted) return
    const current = resolved.current.find(entry => !entry.registration.signal.aborted && entry.contribution.providers?.some(raw =>
      scopedPaletteProviderKey(entry.registration, raw) === provider.key))
    if (current) push({ kind: 'provider', providerKey: provider.key, path, title, owner: current.registration.token })
  }
  // 仅用户改词时在新内容上归顶；子级先完成返回恢复，也不能被父级 effect 再清零。
  useEffect(() => {
    if (!pendingQueryReset.current) return
    pendingQueryReset.current = false
    if (listRef.current) listRef.current.scrollTop = 0
  }, [rootQuery, keyword])
  const restorePosition = (values: string[]) => {
    const saved = pendingRestore.current
    if (!saved || (saved.selection && !values.includes(saved.selection))) return
    pendingRestore.current = undefined
    setSelection(saved.selection)
    if (listRef.current) listRef.current.scrollTop = saved.scrollTop
  }
  useEffect(() => {
    const saved = pendingRestore.current
    if (!saved || saved.selection.startsWith('palette:')) return
    pendingRestore.current = undefined
    if (listRef.current) listRef.current.scrollTop = saved.scrollTop
  }, [page])
  let title = customPage?.title ?? t('命令面板')
  if (page.kind === 'provider') {
    title = currentProvider?.definition.title ?? page.title
    let nodes = currentProvider?.definition.items ?? []
    for (const part of page.path) {
      const node = nodes.find(entry => entry.id === part)
      if (!node) { title = page.title; break }
      title = node.title; nodes = node.children ?? []
    }
  }
  const description = customPage?.description ?? (page.kind === 'provider' ? t('搜索当前模块及其下级命令') : t('搜索并执行命令'))
  const leading = <Button variant="ghost" size="icon-sm" className="-ml-1 shrink-0" aria-label={t('返回')} onClick={back}><ArrowLeft className="size-4" /></Button>
  const pageProps: PalettePageProps | undefined = custom && page.kind === 'page' ? {
    active: open && !invalid, params: page.params, query: keyword, onQueryChange: value => changeQuery(value), leading,
    actions: actionsFor(custom.registration), listRef,
  } : undefined
  const commands = resolved.current.flatMap(({ registration, contribution }) => (contribution.commands ?? []).map(command => ({
    registration, command, value: `command:${JSON.stringify([registration.id, registration.revision, command.id])}`,
  })))
  const groups = new Map<string, typeof commands>()
  for (const command of commands) {
    const entries = groups.get(command.command.group)
    if (entries) entries.push(command)
    else groups.set(command.command.group, [command])
  }
  const alwaysVisible = new Set(commands.filter(entry => entry.command.alwaysVisible).map(entry => entry.value))
  // cmdk 会按分数重排分组。异步挂载的内置组也必须排在已挂载的插件组前，不能只调整 JSX 顺序。
  const providerRanks = providers.map((provider, index) => ({
    itemPrefix: `palette:${JSON.stringify([provider.key]).slice(0, -1)},`,
    controlPrefix: `palette:${provider.key}:`, score: 1 / (index + 2),
  }))
  const rootFilter = (value: string, search: string, keywords?: string[]) => {
    if (value.startsWith('palette:')) return providerRanks.find(rank => value.startsWith(rank.itemPrefix) || value.startsWith(rank.controlPrefix))?.score ?? 1
    return alwaysVisible.has(value) || defaultFilter('', search, keywords) > 0 ? 1 : 0
  }
  const execute = (registration: PaletteRegistration<C>, id: string) => {
    if (!alive.current || !openRef.current || currentRegistry.current !== registry || registration.signal.aborted) return
    const command = resolved.current.find(entry => entry.registration.token === registration.token)?.contribution.commands?.find(entry => entry.id === id)
    if (command) void perform(command.execute)
  }
  const footerHints = compact ? [] : [
    { keys: ['↑', '↓'], label: t('选择') },
    { keys: ['Enter'], label: customPage?.enterLabel ?? (page.kind === 'root' ? t('执行') : t('打开')) },
    ...(customPage?.backspaceLabel ? [{ keys: ['Backspace'], label: customPage.backspaceLabel }] : []),
    { keys: ['Esc'], label: (page.kind === 'root' ? rootQuery : keyword).trim() ? t('清除') : page.kind === 'root' ? t('关闭') : t('返回') },
  ]
  return <CommandDialog open={open} onOpenChange={onOpenChange} title={title} description={description}
    showCloseButton={false} className="sm:max-w-[480px]" commandProps={{
      ...(page.kind === 'root' ? { filter: rootFilter } : {}),
      ...((page.kind === 'provider' || customPage?.shouldFilter === false) ? { shouldFilter: false } : {}),
      value: selection, onValueChange: setSelection,
      onKeyDown: event => { if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) pendingRestore.current = undefined },
      onPointerMove: () => { pendingRestore.current = undefined },
    }} onEscapeKeyDown={event => {
      if (page.kind === 'root') {
        if (rootQuery.trim()) { event.preventDefault(); changeQuery('', true) }
      } else {
        event.preventDefault()
        if (keyword.trim()) changeQuery('')
        else back()
      }
    }}>
    {page.kind === 'root' ? <>
      <CommandInput placeholder={t('输入命令名称…')} aria-label={t('搜索并执行命令')} value={rootQuery} onValueChange={value => changeQuery(value, true)} maxLength={256} autoFocus />
      <CommandList ref={listRef} className={LIST_CLASS} style={{ overflowAnchor: 'none' }}>
        <CommandEmpty>{t('没有匹配的命令。')}</CommandEmpty>
        {[...groups].map(([group, entries]) => <CommandGroup key={group} heading={group}>{entries.map(({ registration, command, value }) =>
          <CommandItem key={value} value={value} keywords={[command.title, ...(command.keywords ?? [])]} onSelect={() => execute(registration, command.id)}>
            {command.icon}<span className="min-w-0 flex-1 truncate">{command.title}{command.description && <span className="block truncate text-xs text-muted-foreground">{command.description}</span>}</span>
            {command.detail != null && <span className="max-w-40 truncate text-xs text-muted-foreground">{command.detail}</span>}
            {command.shortcut && <CommandShortcut>{command.shortcut}</CommandShortcut>}{command.page && <ChevronRight />}
          </CommandItem>)}</CommandGroup>)}
        <PaletteProviderResults providers={providers} cache={resultCache.current} query={rootQuery} root active={open} onPage={onPage} onReady={restorePosition} />
      </CommandList>
    </> : page.kind === 'provider' ? <>
      <CommandInput leading={leading} aria-label={t('搜索当前模块及其下级命令')} placeholder={t('搜索当前模块…')} value={keyword} onValueChange={value => changeQuery(value)} maxLength={256} autoFocus />
      <CommandList ref={listRef} className={LIST_CLASS} style={{ overflowAnchor: 'none' }}>
        {currentProvider && <PaletteProviderResults providers={[currentProvider]} cache={resultCache.current} scopeTitle={title} path={page.path} query={keyword} active={open} onPage={onPage} onReady={restorePosition} />}
      </CommandList>
    </> : customPage && pageProps ? <div key={JSON.stringify([page.moduleId, page.pageId, stack.length])} className="contents">{customPage.render(pageProps)}</div> : null}
    <CommandFooter className="flex-nowrap items-center justify-between gap-x-3">
      <span className="flex min-w-0 flex-wrap items-center gap-x-3">{footerHints.map(hint => <CommandFooterHint key={hint.keys.join('+')} keys={hint.keys} label={hint.label} />)}</span>
      {customPage && pageProps && customPage.footer?.(pageProps)}
    </CommandFooter>
  </CommandDialog>
}
