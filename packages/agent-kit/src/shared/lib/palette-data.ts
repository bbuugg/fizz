/** 命令面板的纯数据层：树搜索 / 分页 / 稳定身份，与 cmdk 和插件运行模式无关。 */
import type { PaletteItem, PaletteQuery, PaletteResult, PaletteResultItem, PluginPaletteDeclaration } from '@fizz/plugin/plugin-palette'

export interface PaletteProvider {
  key: string
  definition: PluginPaletteDeclaration
  /** 内建命令直接铺在根级；普通模块只在空词时显示入口。 */
  contextKey?: string
  context?: unknown
  /** 所属模块注销时同步取消防抖 / 在飞加载。 */
  lifetime?: AbortSignal
  sourceLabel?: string
  /** 宿主来源的语义图标；插件可声明 item.icon，并以 definition.icon 作回退。 */
  itemIcon?: (item: PaletteResultItem) => 'terminal' | 'host' | 'script' | 'conversation'
  inline?: boolean
  searchOnly?: boolean
  /** 已同步数据的即时首屏；异步结果补齐后按路径去重，标题等本地结果优先。 */
  preview?: (query: PaletteQuery) => PaletteResult
  load?: (query: PaletteQuery, signal?: AbortSignal) => Promise<PaletteResult>
  enter?: () => void
  execute: (item: PaletteResultItem) => void | Promise<void>
}
export type PaletteResultCache = Map<string, { cursor?: string; result: PaletteResult }>
const contextIds = new WeakMap<object, number>()
let contextSequence = 0
export function paletteContextId(context: unknown): number {
  if (!context || (typeof context !== 'object' && typeof context !== 'function')) return 0
  if (!contextIds.has(context)) contextIds.set(context, ++contextSequence)
  return contextIds.get(context)!
}
export function cachePaletteResult(cache: PaletteResultCache | undefined, key: string, value: { cursor?: string; result: PaletteResult }): void {
  if (!cache) return
  cache.delete(key)
  cache.set(key, value)
  if (cache.size > 32) cache.delete(cache.keys().next().value!)
}

export function paletteItemKey(providerKey: string, path: readonly string[]): string {
  return `palette:${JSON.stringify([providerKey, path])}`
}
export function paletteMatches(query: string, parts: readonly (string | undefined)[]): boolean {
  const haystack = parts.filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase()
  return query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).every(word => haystack.includes(word))
}
export function searchPaletteTree(provider: PluginPaletteDeclaration, query: PaletteQuery): PaletteResult {
  let nodes = provider.items ?? []
  const parents: string[] = []
  for (const part of query.path) {
    const node = nodes.find(item => item.id === part && item.kind === 'page')
    if (!node) return { items: [] }
    parents.push(node.title)
    nodes = node.children ?? []
  }
  const matches: PaletteResultItem[] = []
  const visit = (items: readonly PaletteItem[], path: string[], labels: string[]): void => {
    for (const item of items) {
      const fullPath = [...path, item.id]
      if (!query.query || paletteMatches(query.query, [provider.title, provider.description, ...(provider.keywords ?? []), ...labels, item.title, item.description, ...(item.keywords ?? [])])) {
        const { children: _children, ...meta } = item
        matches.push({ ...meta, path: fullPath, breadcrumb: labels })
      }
      if (query.query && item.kind === 'page') visit(item.children ?? [], fullPath, [...labels, item.title])
    }
  }
  visit(nodes, query.path, parents)
  const offset = query.cursor && /^\d+$/.test(query.cursor) ? Number(query.cursor) : 0
  const items = matches.slice(offset, offset + query.limit)
  return { items, ...(offset + items.length < matches.length ? { nextCursor: String(offset + items.length) } : {}) }
}

/** 有界并发；同一数据源不并行查询。离开页面丢弃排队项，实际 IPC 完成前不虚假释放槽位。 */
export class PaletteSearchQueue {
  private running = new Set<string>()
  private pending: Array<{ key: string; start: () => void }> = []
  constructor(private readonly concurrency = 4) {}
  run<T>(key: string, task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const abort = (): void => {
        this.pending = this.pending.filter(item => item !== entry)
        reject(new Error('palette search cancelled'))
      }
      const entry = { key, start: (): void => {
        this.running.add(key)
        void Promise.resolve().then(() => signal.aborted ? Promise.reject(new Error('palette search cancelled')) : task()).then(resolve, reject).finally(() => {
          signal.removeEventListener('abort', abort)
          this.running.delete(key)
          this.drain()
        })
      } }
      if (signal.aborted) { reject(new Error('palette search cancelled')); return }
      signal.addEventListener('abort', abort, { once: true })
      this.pending.push(entry)
      this.drain()
    })
  }
  private drain(): void {
    while (this.running.size < this.concurrency) {
      const index = this.pending.findIndex(item => !this.running.has(item.key))
      if (index < 0) return
      this.pending.splice(index, 1)[0]!.start()
    }
  }
}
export const paletteSearchQueue = new PaletteSearchQueue()
