/** 命令面板的数据协议：纯 JSON，静态声明、RPC 和三端共用；不执行字符串代码。 */
export type PaletteParams = Record<string, string | number | boolean>
export type PaletteAction =
  | { type: 'surface'; surfaceId: string; params?: PaletteParams }
  | { type: 'rpc'; method: string; payload?: unknown; confirm?: string }

export interface PaletteItem {
  /** 同级稳定 ID；完整身份由 provider + path 决定。 */
  id: string
  title: string
  /** 条目专用 data:image/* 图标；省略时沿用宿主 / 数据源的默认图标。 */
  icon?: string
  description?: string
  keywords?: string[]
  kind: 'page' | 'action'
  children?: PaletteItem[]
  action?: PaletteAction
}
export interface PluginPaletteDeclaration {
  id: string
  /** 可选 data:image/* 图标；不加载外部 URL。 */
  icon?: string
  title: string
  description?: string
  keywords?: string[]
  /** 静态树与动态 RPC 二选一。RPC 必须是只读、可取消的查询。 */
  items?: PaletteItem[]
  rpc?: string
}
export interface PluginPaletteProviderView extends PluginPaletteDeclaration {
  pluginId: string
  pluginName: string
  pluginI18n?: Record<string, Record<string, string>>
  revision: string
}
export interface PaletteQuery {
  providerId: string
  query: string
  /** 当前页的完整 ID 路径；根为 []。搜索仅限此路径的后代。 */
  path: string[]
  limit: number
  cursor?: string
  locale?: 'zh' | 'en'
}
export interface PaletteResultItem extends Omit<PaletteItem, 'children'> {
  /** 条目自身的完整路径，最后一个片段必须等于 id。 */
  path: string[]
  /** 可选的人类可读的父级名称；省略时展示 path 的父级 ID。 */
  breadcrumb?: string[]
}
export interface PaletteResult { items: PaletteResultItem[]; nextCursor?: string }

const ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/
const METHOD = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
function object(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('palette：需要对象')
  return raw as Record<string, unknown>
}
function fields(row: Record<string, unknown>, allowed: string[]): void {
  for (const key of Object.keys(row)) if (!allowed.includes(key)) throw new Error(`palette：未知字段「${key}」`)
}
function text(raw: unknown, max: number): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > max) throw new Error('palette：字符串为空或过长')
  return raw.trim()
}
function id(raw: unknown): string {
  const value = text(raw, 128)
  if (!ID.test(value)) throw new Error('palette：ID 不合法')
  return value
}
function pathOf(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > 32) throw new Error('palette：path 不合法或超过 32 层')
  return raw.map(id)
}
function iconMetadata(row: Record<string, unknown>): { icon?: string } {
  if (row.icon === undefined) return {}
  const icon = text(row.icon, 64_000)
  if (!icon.startsWith('data:image/')) throw new Error('palette：icon 必须是 data:image/*')
  return { icon }
}
function metadata(row: Record<string, unknown>) {
  const title = text(row.title, 160)
  const description = row.description === undefined ? undefined : text(row.description, 1000)
  let keywords: string[] | undefined
  if (row.keywords !== undefined) {
    if (!Array.isArray(row.keywords) || row.keywords.length > 32) throw new Error('palette：keywords 不合法')
    keywords = row.keywords.map(k => text(k, 160))
  }
  return { title, ...(description ? { description } : {}), ...(keywords ? { keywords } : {}) }
}
export type PaletteSurface = { id: string; placement?: string }
function parseAction(raw: unknown, surfaces?: readonly PaletteSurface[]): PaletteAction {
  const row = object(raw)
  if (row.type === 'surface') {
    fields(row, ['type', 'surfaceId', 'params'])
    const surfaceId = id(row.surfaceId)
    if (surfaces && !surfaces.some(s => s.id === surfaceId && (!s.placement || s.placement === 'tab' || s.placement === 'subpage'))) {
      throw new Error('palette：surfaceId 必须指向插件自己的 tab / subpage 面')
    }
    let params: PaletteParams | undefined
    if (row.params !== undefined) {
      const entries = Object.entries(object(row.params))
      if (entries.length > 32) throw new Error('palette：params 太多')
      params = Object.fromEntries(entries.map(([key, value]) => {
        if (!ID.test(key) || !['string', 'number', 'boolean'].includes(typeof value) ||
          (typeof value === 'number' && !Number.isFinite(value)) || (typeof value === 'string' && value.length > 4096)) {
          throw new Error('palette：params 只支持有限数字、布尔值和短字符串')
        }
        return [key, value]
      })) as PaletteParams
    }
    return { type: 'surface', surfaceId, ...(params ? { params } : {}) }
  }
  if (row.type !== 'rpc') throw new Error('palette：未知动作类型')
  fields(row, ['type', 'method', 'payload', 'confirm'])
  const method = text(row.method, 64)
  if (!METHOD.test(method)) throw new Error('palette：RPC 方法名不合法')
  if (row.payload !== undefined && JSON.stringify(row.payload).length > 16_384) throw new Error('palette：payload 太大')
  return { type: 'rpc', method, ...(row.payload === undefined ? {} : { payload: row.payload }),
    ...(row.confirm === undefined ? {} : { confirm: text(row.confirm, 1000) }) }
}

export function parsePluginPalette(raw: unknown, surfaces?: readonly PaletteSurface[]): PluginPaletteDeclaration[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > 16) throw new Error('client.palette 必须是最多 16 项的数组')
  let count = 0
  const parseItems = (rawItems: unknown, depth: number): PaletteItem[] => {
    if (!Array.isArray(rawItems) || depth > 32) throw new Error('palette：items 不合法或嵌套过深')
    const seen = new Set<string>()
    return rawItems.map(rawItem => {
      if (++count > 2000) throw new Error('palette：静态条目最多 2000 项')
      const row = object(rawItem)
      fields(row, ['id', 'title', 'description', 'keywords', 'icon', 'kind', 'children', 'action'])
      const itemId = id(row.id)
      if (seen.has(itemId)) throw new Error('palette：同级 ID 重复')
      seen.add(itemId)
      const meta = { id: itemId, ...metadata(row), ...iconMetadata(row) }
      if (row.kind === 'page' && row.action === undefined) return { ...meta, kind: 'page', children: parseItems(row.children ?? [], depth + 1) }
      if (row.kind !== 'action' || row.children !== undefined) throw new Error('palette：页面 / 动作声明不合法')
      return { ...meta, kind: 'action', action: parseAction(row.action, surfaces) }
    })
  }
  const seen = new Set<string>()
  return raw.map(value => {
    const row = object(value)
    fields(row, ['id', 'title', 'description', 'keywords', 'items', 'rpc', 'icon'])
    const providerId = id(row.id)
    if (seen.has(providerId)) throw new Error('palette：provider ID 重复')
    seen.add(providerId)
    if ((row.items === undefined) === (row.rpc === undefined)) throw new Error('palette：items 与 rpc 必须二选一')
    const meta = { id: providerId, ...metadata(row), ...iconMetadata(row) }
    if (row.rpc !== undefined) {
      const rpc = text(row.rpc, 64)
      if (!METHOD.test(rpc)) throw new Error('palette：RPC 方法名不合法')
      return { ...meta, rpc }
    }
    return { ...meta, items: parseItems(row.items, 1) }
  })
}

export function parsePaletteQuery(raw: unknown): PaletteQuery {
  const row = object(raw)
  fields(row, ['providerId', 'query', 'path', 'limit', 'cursor', 'locale'])
  if (typeof row.query !== 'string' || row.query.length > 256) throw new Error('palette：query 最长 256 字符')
  if (row.limit !== undefined && (typeof row.limit !== 'number' || !Number.isInteger(row.limit) || row.limit < 1 || row.limit > 50)) throw new Error('palette：limit 必须为 1–50')
  if (row.locale !== undefined && row.locale !== 'zh' && row.locale !== 'en') throw new Error('palette：locale 不合法')
  return { providerId: id(row.providerId), query: row.query.trim(), path: pathOf(row.path), limit: row.limit as number ?? 30,
    ...(row.cursor === undefined ? {} : { cursor: text(row.cursor, 512) }),
    ...(row.locale === undefined ? {} : { locale: row.locale as 'zh' | 'en' }) }
}

/** 动态结果再次验形：禁止跨作用域注入、重复身份、任意 URL / JS 动作及越界面引用。 */
export function parsePaletteResult(raw: unknown, query: PaletteQuery, surfaces?: readonly PaletteSurface[]): PaletteResult {
  const result = object(raw)
  fields(result, ['items', 'nextCursor'])
  if (!Array.isArray(result.items) || result.items.length > query.limit) throw new Error('palette：结果超过 limit 或缺少 items')
  const seen = new Set<string>()
  const items = result.items.map(value => {
    const row = object(value)
    fields(row, ['id', 'title', 'description', 'keywords', 'icon', 'kind', 'action', 'path', 'breadcrumb'])
    const itemId = id(row.id)
    const path = pathOf(row.path)
    if (path.length <= query.path.length || path.at(-1) !== itemId || !query.path.every((p, i) => p === path[i]) ||
      (!query.query && path.length !== query.path.length + 1)) throw new Error('palette：结果路径不在当前范围内')
    const key = JSON.stringify(path)
    if (seen.has(key)) throw new Error('palette：结果路径重复')
    seen.add(key)
    if (row.kind !== 'action' && row.kind !== 'page') throw new Error('palette：结果类型不合法')
    if (row.kind === 'page' && row.action !== undefined) throw new Error('palette：页面不能执行动作')
    let breadcrumb: string[] | undefined
    if (row.breadcrumb !== undefined) {
      if (!Array.isArray(row.breadcrumb) || row.breadcrumb.length > 32) throw new Error('palette：breadcrumb 不合法')
      breadcrumb = row.breadcrumb.map(p => text(p, 160))
    }
    return { id: itemId, ...metadata(row), ...iconMetadata(row), kind: row.kind as PaletteItem['kind'], path,
      ...(breadcrumb ? { breadcrumb } : {}), ...(row.kind === 'action' ? { action: parseAction(row.action, surfaces) } : {}) }
  })
  return { items, ...(result.nextCursor === undefined ? {} : { nextCursor: text(result.nextCursor, 512) }) }
}
