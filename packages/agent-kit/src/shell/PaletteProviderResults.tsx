/** Provider 的统一列表：宿主只渲染 JSON；异步命中不能再被 cmdk 按标题二次过滤。 */
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Cloud, FileCode2, Folder, Loader2, MessageSquare, SquareTerminal } from 'lucide-react'
import { CommandGroup, CommandItem } from '@fizz/ui/command'
import type { PaletteResult, PaletteResultItem } from '@fizz/plugin/plugin-palette'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { getLanguage } from '@fizz/i18n'
import { cachePaletteResult, paletteContextId, paletteItemKey, paletteMatches, paletteSearchQueue, searchPaletteTree, type PaletteProvider, type PaletteResultCache } from '@fizz/agent-kit/shared/lib/palette-data'

type Props = {
  providers: readonly PaletteProvider[]
  query: string
  path?: string[]
  scopeTitle?: string
  root?: boolean
  cache?: PaletteResultCache
  active: boolean
  onPage: (provider: PaletteProvider, path: string[], title: string) => void
  onReady?: (values: string[]) => void
}
const EMPTY: PaletteResult = { items: [] }
const ITEM_ICONS = { terminal: SquareTerminal, host: Cloud, script: FileCode2, conversation: MessageSquare }
function itemIcon(provider: PaletteProvider, item: PaletteResultItem) {
  if (item.icon) return <img src={item.icon} alt="" className="size-4 shrink-0 object-contain" />
  if (item.kind === 'page') return <Folder aria-hidden="true" />
  const name = provider.itemIcon?.(item)
  if (name) {
    const Icon = ITEM_ICONS[name]
    return <Icon aria-hidden="true" />
  }
  if (provider.definition.icon) return <img src={provider.definition.icon} alt="" className="size-4 shrink-0 object-contain" />
  return <SquareTerminal aria-hidden="true" />
}
export function PaletteProviderResults(props: Props) {
  return <>{props.providers.map(provider => <ProviderGroup key={JSON.stringify([provider.key, props.path ?? []])} {...props} provider={provider} />)}</>
}
function ProviderGroup({ provider, query, path = [], root = false, cache, scopeTitle, active, onPage, onReady }: Omit<Props, 'providers'> & { provider: PaletteProvider }) {
  const t = useT()
  const trimmed = query.trim().slice(0, 256)
  const definition = provider.definition
  // 模块按最新上下文解析贡献，声明对象可重建；不能因此重启每条在飞搜索。
  const definitionKey = JSON.stringify(definition)
  const pathKey = JSON.stringify(path)
  const base = JSON.stringify([provider.key, definitionKey, path, trimmed, getLanguage(), provider.contextKey, paletteContextId(provider.context)])
  const cached = cache?.get(base)
  const [cursorState, setCursor] = useState<{ key: string; value?: string }>(() => ({ key: base, value: cached?.cursor }))
  const cursor = cursorState.key === base ? cursorState.value : cached?.cursor
  const [retry, setRetry] = useState(0)
  const [remote, setRemote] = useState<{ key: string; result: PaletteResult; pending: boolean; error: boolean }>({ key: '', result: EMPTY, pending: false, error: false })
  const remoteRef = useRef(remote)
  remoteRef.current = remote
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const loadRef = useRef(provider.load)
  loadRef.current = provider.load
  const shouldLoad = active && !!provider.load && (!root || !!trimmed) && (!cached || cached.cursor !== cursor)
  const locale = getLanguage() === 'en' ? 'en' : 'zh'
  useEffect(() => {
    if (!shouldLoad || provider.lifetime?.aborted) return
    const controller = new AbortController()
    const load = loadRef.current!
    let cancelled = false
    let deadline: ReturnType<typeof setTimeout> | undefined
    const timer = setTimeout(() => {
      setRemote(prev => ({ key: base, result: prev.key === base ? prev.result : cache?.get(base)?.result ?? EMPTY, pending: true, error: false }))
      deadline = setTimeout(() => {
        if (cancelled) return
        controller.abort()
        setRemote(prev => ({ key: base, result: prev.key === base ? prev.result : EMPTY, pending: false, error: true }))
      }, 6000)
      void paletteSearchQueue.run(provider.key, () => load({ providerId: definition.id, query: trimmed, path: JSON.parse(pathKey) as string[], limit: 30, locale, ...(cursor ? { cursor } : {}) }, controller.signal), controller.signal)
        .then(result => {
          if (cancelled || controller.signal.aborted) return
          const previous = remoteRef.current
          const previousResult = previous.key === base ? previous.result : cache?.get(base)?.result ?? EMPTY
          const seen = new Set<string>()
          const items = [...(cursor ? previousResult.items : []), ...result.items].filter(item => {
            const key = JSON.stringify(item.path)
            if (seen.has(key)) return false
            seen.add(key)
            return true
          }).slice(0, 300)
          const merged = { items, ...(result.nextCursor && result.nextCursor !== cursor && items.length < 300 ? { nextCursor: result.nextCursor } : {}) }
          cachePaletteResult(cache, base, { result: merged, cursor })
          setRemote({ key: base, result: merged, pending: false, error: false })
        }, () => {
          if (!cancelled) setRemote(prev => ({ key: base, result: prev.key === base ? prev.result : EMPTY, pending: false, error: true }))
        }).finally(() => clearTimeout(deadline))
    }, trimmed ? 250 : 0)
    // 防抖计时器会随模块卸载一并清理；不能只忽略最终响应。
    const cancel = () => { cancelled = true; clearTimeout(timer); clearTimeout(deadline); controller.abort() }
    provider.lifetime?.addEventListener('abort', cancel, { once: true })
    return () => { cancel(); provider.lifetime?.removeEventListener('abort', cancel) }
    // 声明内容而非对象身份是失效键；app / provider 包装对象不是 effect 依赖。
  }, [shouldLoad, base, cursor, retry, definitionKey, provider.key, provider.context, provider.lifetime, trimmed, locale, pathKey, cache])
  const loaded = provider.load
    ? remote.key === base ? remote.result : cached?.result ?? EMPTY
    : searchPaletteTree(definition, { providerId: definition.id, path, query: trimmed, limit: Math.min(300, 30 + Number(cursor ?? 0)) })
  const preview = provider.preview?.({ providerId: definition.id, path, query: trimmed, limit: 30, locale })
  const seen = new Set<string>()
  const result = preview ? { ...loaded, items: [...preview.items, ...loaded.items].filter(item => {
    const key = JSON.stringify(item.path)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 30) } : loaded
  const error = shouldLoad && remote.key === base && remote.error
  const pending = shouldLoad && (remote.key !== base || remote.pending)
  const entry = root && !provider.inline && !provider.searchOnly && (!trimmed || paletteMatches(trimmed, [definition.title, definition.description, ...(definition.keywords ?? [])]))
  const visibleItems = root && !trimmed && !provider.inline ? [] : result.items
  const entryKey = paletteItemKey(provider.key, [])
  const values = [...(entry ? [entryKey] : []), ...visibleItems.map(item => paletteItemKey(provider.key, item.path))]
  const valuesKey = JSON.stringify(values)
  useEffect(() => { readyRef.current?.(JSON.parse(valuesKey) as string[]) }, [valuesKey])
  if (root && !entry && !visibleItems.length && !pending && !error) return null
  return <CommandGroup heading={!root && scopeTitle ? scopeTitle : provider.sourceLabel ?? definition.title}>
    {entry && <CommandItem value={entryKey} onSelect={() => provider.enter ? provider.enter() : onPage(provider, [], definition.title)}>
      {definition.icon ? <img src={definition.icon} alt="" className="size-4 shrink-0 object-contain" /> : <Folder />}<span className="min-w-0 flex-1 truncate">{definition.title}</span><ChevronRight />
    </CommandItem>}
    {visibleItems.map(item => <CommandItem key={paletteItemKey(provider.key, item.path)} value={paletteItemKey(provider.key, item.path)}
      onSelect={() => item.kind === 'page' ? onPage(provider, item.path, item.title) : void provider.execute(item)}>
      {itemIcon(provider, item)}
      <div className="min-w-0 flex-1"><div className="truncate">{item.title}</div>
        {item.description && <p className="truncate text-xs text-muted-foreground">{item.description}</p>}
      </div>
      <span className="max-w-40 truncate text-xs text-muted-foreground">{(item.breadcrumb ?? item.path.slice(0, -1)).join(' › ')}</span>
      {item.kind === 'page' && <ChevronRight />}
    </CommandItem>)}
    {pending && <div role="progressbar" aria-label={t('搜索中…')}aria-valuetext={t('搜索中…')} className="flex items-center gap-2 px-2 py-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />{t('搜索中…')}</div>}
    {error && <><p role="status" className="px-2 py-1 text-sm text-muted-foreground">{t('此数据源暂不可用，其他结果不受影响')}</p>
      <CommandItem value={`palette:${provider.key}:retry`} onSelect={() => setRetry(n => n + 1)}>{t('重试')}</CommandItem></>}
    {!pending && !error && !visibleItems.length && !entry && <p role="status" className="px-2 py-4 text-sm text-muted-foreground">{t('没有匹配的命令。')}</p>}
    {result.nextCursor && result.items.length < 300 && !pending && !error && <CommandItem value={`palette:${provider.key}:more`} onSelect={() => {
      const value = provider.load ? result.nextCursor : String(Number(cursor ?? 0) + 30)
      if (!provider.load) cachePaletteResult(cache, base, { result: EMPTY, cursor: value })
      setCursor({ key: base, value })
    }}>{t('加载更多')}</CommandItem>}
  </CommandGroup>
}
