import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import * as icons from 'lucide-react'
import { Search, Wrench } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Spinner } from '@fizz/ui/spinner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { categories, searchTools, titleOf, toolById, type Language, type Tool } from './catalog'
import { pageLoaders } from './pages'
import { OpenToolContext } from './components/ToolLink'
import { setNotify } from './lib/notify'
import { disposeAssets } from './lib/assets'
import './toolbox.css'
import './utilities.css'

export const messages = {
  zh: { title: '工具箱', search: '搜索工具名称、说明或关键词', all: '全部分类', empty: '没有匹配的工具', loading: '加载工具中…', failed: '工具加载失败，请重试', retry: '重试', missing: '工具不存在或已移除', browse: '浏览工具箱', note: '文件与输入由浏览器本地处理。联网工具及远程图片请求除外。', count: '共 {count} 个工具' },
  en: { title: 'Toolbox', search: 'Search names, descriptions or keywords', all: 'All categories', empty: 'No matching tools', loading: 'Loading tool…', failed: 'Unable to load this tool. Please retry.', retry: 'Retry', missing: 'This tool is unavailable', browse: 'Browse toolbox', note: 'Files and inputs are processed in your browser, except network tools and remote image requests.', count: '{count} tools' },
}
function ToolIcon({ tool }: { tool: Tool }) {
  const Icon = (icons as unknown as Record<string, typeof Wrench>)[tool.icon] ?? Wrench
  return <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
}
class ToolBoundary extends Component<{ children: (revision: number) => ReactNode; fallback: (retry: () => void) => ReactNode }, { failed: boolean; revision: number }> {
  state = { failed: false, revision: 0 }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? this.props.fallback(() => this.setState(state => ({ failed: false, revision: state.revision + 1 }))) : <div key={this.state.revision} className="h-full min-h-0">{this.props.children(this.state.revision)}</div>
  }
}
/** React.lazy 会缓存失败；显式重试时必须换实例，才会再次调用可重试的 chunk 加载器。 */
function ToolPage({ load, revision }: { load: () => Promise<{ default: ComponentType }>; revision: number }) {
  const Page = useMemo(() => lazy(load), [load, revision])
  return <Page />
}
function Library({ ctx, language, open }: { ctx: Context; language: Language; open: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const results = searchTools(query, category)
  return <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
    <header className="space-y-2"><h1 className="flex items-center gap-2 text-xl font-semibold"><Wrench aria-hidden="true" className="size-5" />{ctx.i18n.t('title')}</h1><p className="text-sm text-muted-foreground">{ctx.i18n.t('note')}</p></header>
    <div className="flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input variant="muted" value={query} onChange={event => setQuery(event.target.value)} className="pl-9" placeholder={ctx.i18n.t('search')} aria-label={ctx.i18n.t('search')} /></div>
      <Select value={category} onValueChange={setCategory}><SelectTrigger variant="muted" className="w-full sm:w-48" aria-label={ctx.i18n.t('all')}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{ctx.i18n.t('all')}</SelectItem>{categories.map(group => <SelectItem key={group.id} value={group.id}>{titleOf(group, language)}</SelectItem>)}</SelectContent></Select>
    </div>
    <p role="status" className="text-sm text-muted-foreground">{ctx.i18n.t('count', { count: results.length })}</p>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{results.map(tool => <button key={tool.id} type="button" onClick={() => open(tool.id)} className="flex min-w-0 items-start gap-3 whitespace-normal rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ToolIcon tool={tool} /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="block font-medium text-foreground">{titleOf(tool, language)}</span><span className="mt-1 block text-xs text-muted-foreground">{language === 'en' ? tool.enTitle : tool.description}</span></span></button>)}</div>
    {!results.length && <p className="py-10 text-center text-muted-foreground">{ctx.i18n.t('empty')}</p>}
  </div>
}
function Toolbox({ ctx, surfaceId }: { ctx: Context; surfaceId: string }) {
  const language: Language = ctx.i18n.language === 'en' ? 'en' : 'zh'
  const tool = toolById(ctx.params?.tool)
  const open = useCallback((id: string) => {
    const selected = toolById(id)
    if (selected) ctx.openView({ surfaceId: 'tool', params: { tool: selected.id }, label: titleOf(selected, language) })
  }, [ctx.openView, language])
  const label = surfaceId === 'tool' && tool ? titleOf(tool, language) : ctx.i18n.t('title')
  useEffect(() => { ctx.setTitle(label) }, [ctx.setTitle, label])
  useEffect(() => {
    if (surfaceId === 'tool' && tool) {
      ctx.setTabIcon(<ToolIcon tool={tool} />)
      return () => ctx.setTabIcon(null)
    }
  }, [ctx.setTabIcon, surfaceId, tool])
  const loadPage = tool && pageLoaders[tool.id]
  return <OpenToolContext.Provider value={open}><div className="fizz-toolbox h-full min-h-0 overflow-auto bg-background text-foreground">
    {surfaceId === 'main' ? <Library ctx={ctx} language={language} open={open} /> : loadPage ?
      <ToolBoundary key={tool.id} fallback={retry => <div role="alert" className="space-y-3 p-6"><p>{ctx.i18n.t('failed')}</p><Button variant="outline" onClick={retry}>{ctx.i18n.t('retry')}</Button></div>}>{revision => <Suspense fallback={<div className="flex h-full min-h-0 items-center justify-center"><Spinner aria-label={ctx.i18n.t('loading')} className="toolbox-loading-spinner size-6 text-muted-foreground" /></div>}><ToolPage load={loadPage} revision={revision} /></Suspense>}</ToolBoundary>
      : <div role="status" className="space-y-3 p-6"><p>{ctx.i18n.t('missing')}</p><Button variant="outline" onClick={() => ctx.openView({ surfaceId: 'main', label: ctx.i18n.t('title') })}>{ctx.i18n.t('browse')}</Button></div>}
  </div></OpenToolContext.Provider>
}
export function render(surfaceId: string, ctx: Context) {
  if (surfaceId !== 'main' && surfaceId !== 'tool') return null
  setNotify(ctx.notify)
  return <Toolbox surfaceId={surfaceId} ctx={ctx} />
}
export function dispose() { disposeAssets(); setNotify(undefined) }
