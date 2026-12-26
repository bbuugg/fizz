type Translate = (key: string, vars?: Record<string, string | number>) => string
const fallbackT: Translate = (key, vars) => vars ? key.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : key

/**
 * 接口调试插件的纯函数工具集（无 React / 无副作用）：请求头整理、cURL 解析、
 * 查询参数、响应体格式化等。
 */
import type {
  ApiBodyType,
  ApiFormField,
  ApiGroup,
  ApiHeaderPair,
  ApiHttpRequest,
  ApiRequestEntry
} from '../shared/types'

export const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']

export const BODY_TYPES: Array<{ value: ApiBodyType; label: string; shortLabel?: string }> = [
  { value: 'none', label: 'none' },
  { value: 'raw', label: 'raw' },
  { value: 'x-www-form-urlencoded', label: 'x-www-form-urlencoded', shortLabel: 'urlencoded' },
  { value: 'form-data', label: 'form-data' }
]

export function contentTypeForBodyType(type: ApiBodyType): string | null {
  if (type === 'x-www-form-urlencoded') return 'application/x-www-form-urlencoded'
  if (type === 'form-data') return 'multipart/form-data'
  return null
}

export function isFormContentType(value: string): boolean {
  const ct = String(value || '')
    .trim()
    .toLowerCase()
  return ct.startsWith('multipart/form-data') || ct.startsWith('application/x-www-form-urlencoded')
}

export function emptyHeader(): ApiHeaderPair {
  return { key: '', value: '', enabled: true }
}

export function isRowEnabled(row: { enabled?: boolean } | null | undefined): boolean {
  return row?.enabled !== false
}

export function isBlankHeader(p: ApiHeaderPair): boolean {
  return !(p?.key ?? '').trim() && !(p?.value ?? '').trim()
}

function resetBlankSlot<T extends { enabled?: boolean }>(
  rows: T[],
  isBlank: (row: T) => boolean
): T[] {
  const last = rows[rows.length - 1]
  if (!last || last.enabled !== false || !isBlank(last)) return rows
  rows[rows.length - 1] = { ...last, enabled: true }
  return rows
}

export function tidyHeaderRows(list: ApiHeaderPair[]): ApiHeaderPair[] {
  const next = list.length ? [...list] : [emptyHeader()]
  if (!isBlankHeader(next[next.length - 1])) next.push(emptyHeader())
  while (
    next.length > 1 &&
    isBlankHeader(next[next.length - 1]) &&
    isBlankHeader(next[next.length - 2])
  ) {
    next.pop()
  }
  return resetBlankSlot(next, isBlankHeader)
}

export function pairsToHeaders(pairs: ApiHeaderPair[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of pairs || []) {
    if (!isRowEnabled(p)) continue
    const k = (p.key || '').trim()
    if (!k) continue
    out[k] = (p.value || '').trim()
  }
  return out
}

export function buildSendRequest(input: {
  method: string
  url: string
  headers: ApiHeaderPair[]
  bodyType: ApiBodyType
  body: string
  urlencoded: ApiHeaderPair[]
  formFields: ApiFormField[]
}): ApiHttpRequest {
  return {
    method: input.method,
    url: input.url,
    headers: pairsToHeaders(input.headers),
    bodyType: input.bodyType,
    body: input.body,
    urlencoded: input.urlencoded,
    formFields: input.formFields
  }
}

export function normalizeHeaders(raw: unknown): ApiHeaderPair[] {
  if (Array.isArray(raw)) {
    const pairs = raw
      .filter((p) => p && typeof p === 'object')
      .map((p) => ({
        key: String((p as ApiHeaderPair).key ?? ''),
        value: String((p as ApiHeaderPair).value ?? ''),
        ...(typeof (p as ApiHeaderPair).enabled === 'boolean'
          ? { enabled: (p as ApiHeaderPair).enabled }
          : {})
      }))
    return pairs.length ? pairs : [emptyHeader()]
  }
  if (typeof raw === 'string') {
    const pairs: ApiHeaderPair[] = []
    for (const line of raw.split('\n')) {
      const i = line.indexOf(':')
      if (i <= 0) continue
      pairs.push({ key: line.slice(0, i).trim(), value: line.slice(i + 1).trim() })
    }
    return pairs.length ? pairs : [emptyHeader()]
  }
  return [emptyHeader()]
}

export function emptyFormField(): ApiFormField {
  return { key: '', value: '', isFile: false, enabled: true }
}

export function isBlankFormField(f: ApiFormField): boolean {
  return !(f?.key ?? '').trim() && !(f?.value ?? '').trim() && !f?.fileName
}

export function tidyFormRows(list: ApiFormField[]): ApiFormField[] {
  const next = list.length ? [...list] : [emptyFormField()]
  if (!isBlankFormField(next[next.length - 1])) next.push(emptyFormField())
  while (
    next.length > 1 &&
    isBlankFormField(next[next.length - 1]) &&
    isBlankFormField(next[next.length - 2])
  ) {
    next.pop()
  }
  return resetBlankSlot(next, isBlankFormField)
}

export function normalizeFormFields(raw: unknown): ApiFormField[] {
  if (!Array.isArray(raw)) return [emptyFormField()]
  const fields = raw
    .filter((f) => f && typeof f === 'object')
    .map((f) => ({
      key: String((f as ApiFormField).key ?? ''),
      value: String((f as ApiFormField).value ?? ''),
      isFile: (f as ApiFormField).isFile === true,
      ...(typeof (f as ApiFormField).fileName === 'string'
        ? { fileName: (f as ApiFormField).fileName }
        : {}),
      ...(typeof (f as ApiFormField).enabled === 'boolean'
        ? { enabled: (f as ApiFormField).enabled }
        : {})
    }))
  return fields.length ? fields : [emptyFormField()]
}

export function setContentType(rows: ApiHeaderPair[], value: string): ApiHeaderPair[] {
  const idx = rows.findIndex((p) => (p?.key ?? '').trim().toLowerCase() === 'content-type')
  if (idx >= 0) {
    return tidyHeaderRows(rows.map((p, i) => (i === idx ? { ...p, value, enabled: true } : p)))
  }
  const kept = rows.filter((p) => !isBlankHeader(p))
  kept.push({ key: 'Content-Type', value, enabled: true })
  return tidyHeaderRows(kept)
}

export function baseNameOf(filePath: string): string {
  const parts = String(filePath || '')
    .split(/[\\/]/)
    .filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

export function parseQueryParams(url: string): ApiHeaderPair[] {
  const qIdx = String(url ?? '').indexOf('?')
  if (qIdx < 0) return []
  let qs = url.slice(qIdx + 1)
  const hIdx = qs.indexOf('#')
  if (hIdx >= 0) qs = qs.slice(0, hIdx)
  if (!qs) return []
  const out: ApiHeaderPair[] = []
  for (const pair of qs.split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    if (eq < 0) {
      out.push({ key: safeDecode(pair), value: '' })
    } else {
      out.push({ key: safeDecode(pair.slice(0, eq)), value: safeDecode(pair.slice(eq + 1)) })
    }
  }
  return out
}

export function serializeParams(params: ApiHeaderPair[]): string {
  const parts: string[] = []
  for (const p of params || []) {
    if (!isRowEnabled(p)) continue
    const k = (p.key ?? '').trim()
    if (!k) continue
    parts.push(encodeURIComponent(p.key) + '=' + encodeURIComponent(p.value ?? ''))
  }
  return parts.join('&')
}

export function withQuery(url: string, query: string): string {
  const raw = String(url ?? '')
  const qIdx = raw.indexOf('?')
  let base: string
  let hash = ''
  if (qIdx < 0) {
    const hIdx = raw.indexOf('#')
    if (hIdx < 0) {
      base = raw
    } else {
      base = raw.slice(0, hIdx)
      hash = raw.slice(hIdx)
    }
  } else {
    base = raw.slice(0, qIdx)
    const after = raw.slice(qIdx + 1)
    const hIdx = after.indexOf('#')
    hash = hIdx < 0 ? '' : '#' + after.slice(hIdx + 1)
  }
  return query ? base + '?' + query + hash : base + hash
}

export interface ParsedCurl {
  method: string
  url: string
  headers: ApiHeaderPair[]
  body: string
  bodyType?: ApiBodyType
  bodyFields?: ApiFormField[]
}

function parseCurlFormPart(part: string): ApiFormField {
  const raw = String(part || '')
  const eq = raw.indexOf('=')
  if (eq < 0) return { key: raw.trim(), value: '', isFile: false }
  const key = raw.slice(0, eq).trim()
  const rest = raw.slice(eq + 1)
  if (rest.startsWith('@')) {
    const path = rest.slice(1).split(';')[0]
    return { key, value: '', isFile: true, fileName: baseNameOf(path) }
  }
  const value = rest.startsWith('<') ? rest.slice(1) : rest
  return { key, value, isFile: false }
}

export function parseCurl(cmd: string, t: Translate = fallbackT): ParsedCurl {
  const text = String(cmd || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\\\n/g, ' ')
    .replace(/\^\n/g, ' ')
    .replace(/`\n/g, ' ')
  const tokens: string[] = []
  let cur = ''
  let quote: string | null = null
  let has = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) {
        quote = null
      } else if (quote === '"' && ch === '\\' && text[i + 1] !== undefined) {
        cur += text[++i]
      } else {
        cur += ch
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (cur || has) {
        tokens.push(cur)
        cur = ''
        has = false
      }
    } else {
      cur += ch
    }
  }
  if (cur || has) tokens.push(cur)

  if (!tokens.length || tokens[0] !== 'curl') {
    throw new Error(t("不是有效的 cURL 命令（需以 curl 开头）"))
  }

  const optValue = (i: number): string => {
    const v = tokens[i + 1]
    if (v === undefined) throw new Error(t("cURL 参数缺少值：") + tokens[i])
    return v
  }

  let method: string | null = null
  let url = ''
  let basic: string | null = null
  let isGet = false
  const headerLines: string[] = []
  const dataParts: string[] = []
  const formParts: string[] = []
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '-X' || t === '--request') {
      method = optValue(i).toUpperCase()
      i++
    } else if (t === '-H' || t === '--header') {
      headerLines.push(optValue(i))
      i++
    } else if (
      t === '-d' ||
      t === '--data' ||
      t === '--data-raw' ||
      t === '--data-binary' ||
      t === '--data-ascii' ||
      t === '--data-urlencode'
    ) {
      dataParts.push(optValue(i))
      i++
    } else if (t === '--json') {
      headerLines.push('Content-Type: application/json', 'Accept: application/json')
      dataParts.push(optValue(i))
      i++
    } else if (t === '-F' || t === '--form') {
      formParts.push(optValue(i))
      i++
    } else if (t === '-u' || t === '--user') {
      basic = optValue(i)
      i++
    } else if (t === '-G' || t === '--get') {
      isGet = true
    } else if (t.startsWith('-')) {
      // 忽略其它选项
    } else if (!url) {
      url = t
    }
  }

  if (!url) throw new Error(t("cURL 命令中未找到请求地址"))

  const pairs: ApiHeaderPair[] = []
  for (const line of headerLines) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    pairs.push({ key: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() })
  }
  if (basic) {
    pairs.push({ key: 'Authorization', value: 'Basic ' + btoa(basic) })
  }

  let body = ''
  let autoCt: string | null = null
  let bodyType: ApiBodyType | undefined
  let bodyFields: ApiFormField[] | undefined
  if (formParts.length) {
    bodyType = 'form-data'
    bodyFields = formParts.map(parseCurlFormPart)
    if (!pairs.some((p) => p.key.toLowerCase() === 'content-type')) {
      autoCt = 'multipart/form-data'
      pairs.push({ key: 'Content-Type', value: autoCt })
    }
  } else if (dataParts.length) {
    body = dataParts.join('&')
    if (!pairs.some((p) => p.key.toLowerCase() === 'content-type')) {
      autoCt = 'application/x-www-form-urlencoded'
      pairs.push({ key: 'Content-Type', value: autoCt })
    }
  }

  if (isGet) {
    method = 'GET'
    if (body) {
      url += (url.includes('?') ? '&' : '?') + body.replace(/&$/, '')
      body = ''
    }
    if (autoCt) {
      const idx = pairs.findIndex((p) => p.key.toLowerCase() === 'content-type' && p.value === autoCt)
      if (idx >= 0) pairs.splice(idx, 1)
    }
  }

  if (!/^https?:\/\//i.test(url)) {
    url = 'http://' + url
  }

  return {
    method: method || (dataParts.length || formParts.length ? 'POST' : 'GET'),
    url,
    headers: pairs,
    body,
    bodyType,
    bodyFields
  }
}

export function contentTypeOf(headers: ApiHeaderPair[]): string {
  for (const p of headers || []) {
    if (!isRowEnabled(p)) continue
    if ((p?.key ?? '').trim().toLowerCase() === 'content-type') return p?.value ?? ''
  }
  return ''
}

export function bodyLanguageOf(contentType: string): string {
  const ct = String(contentType || '')
    .trim()
    .toLowerCase()
  if (!ct) return 'json'
  if (ct.includes('json')) return 'json'
  if (ct.includes('xml')) return 'xml'
  if (ct.includes('html')) return 'html'
  if (ct.includes('javascript') || ct.includes('ecmascript')) return 'javascript'
  if (ct.includes('yaml') || ct.includes('yml')) return 'yaml'
  return 'plaintext'
}

export function formatBody(body: string, contentType: string, enabled: boolean): string {
  if (!body || !enabled) return body
  const ct = String(contentType || '').toLowerCase()
  const trimmed = body.trimStart()
  const looksJson = ct.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')
  if (looksJson) {
    try {
      return JSON.stringify(JSON.parse(body), null, 2)
    } catch {
      return body
    }
  }
  return body
}

export function relTime(ts: number, t: Translate = fallbackT): string {
  const d = Date.now() - ts
  if (d < 60_000) return t("刚刚")
  if (d < 3_600_000) return t("{n} 分钟前", { n: Math.floor(d / 60_000) })
  if (d < 86_400_000) return t("{n} 小时前", { n: Math.floor(d / 3_600_000) })
  return new Date(ts).toLocaleString()
}

export function statusClass(status: number): string {
  if (!status) return 'bg-destructive/15 text-destructive'
  return status < 400 ? 'bg-emerald-500/15 text-emerald-500' : 'bg-destructive/15 text-destructive'
}

export function methodClass(method: string): string {
  switch (String(method || '').toUpperCase()) {
    case 'GET':
      return 'text-emerald-500'
    case 'POST':
      return 'text-blue-500'
    case 'PUT':
      return 'text-amber-500'
    case 'PATCH':
      return 'text-violet-500'
    case 'DELETE':
      return 'text-destructive'
    case 'WS':
      return 'text-violet-500'
    default:
      return 'text-muted-foreground'
  }
}

export function formatBytes(n: number): string {
  if (!n) return '0 B'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function utf8ToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text))
}

/** 请求地址的展示文案：去掉协议头；侧栏已有方法徽标时直接用它，不再重复拼方法 */
export function requestUrlLabel(url: string): string {
  return String(url || '').replace(/^https?:\/\//i, '')
}

export function requestNameOf(method: string, url: string): string {
  const trimmed = requestUrlLabel(url)
  return trimmed ? `${String(method || '').toUpperCase()} ${trimmed}` : String(method || '').toUpperCase()
}

/** 分组树节点：children 按 groups 数组顺序（= 展示顺序），items 是直接挂在组内的请求 */
export interface ApiGroupNode {
  group: ApiGroup
  children: ApiGroupNode[]
  items: ApiRequestEntry[]
}

export interface ApiTree {
  roots: ApiGroupNode[]
  ungrouped: ApiRequestEntry[]
}

/** 由「扁平分组数组 + 请求列表」构建分组树（与主机侧栏 group-tree 同一套口径） */
export function buildApiTree(groups: ApiGroup[], requests: ApiRequestEntry[]): ApiTree {
  const nodes = new Map<string, ApiGroupNode>()
  for (const g of groups) {
    nodes.set(g.id, { group: g, children: [], items: [] })
  }
  const roots: ApiGroupNode[] = []
  for (const g of groups) {
    const node = nodes.get(g.id)!
    const parent = g.parentId ? nodes.get(g.parentId) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  for (const r of requests) {
    const node = r.groupId ? nodes.get(r.groupId) : undefined
    if (node) node.items.push(r)
  }
  const ungrouped = requests.filter((r) => !r.groupId || !nodes.has(r.groupId))
  return { roots, ungrouped }
}

/**
 * 按查询词过滤分组树（与主机侧栏 host-search 同一套规则）：
 * 1. 分组名命中 → 整棵子树原样保留；
 * 2. 请求命中（名称 / 地址 / 方法）→ 保留该请求与整条祖先链；
 * 3. 都没命中 → 该分支消失。
 */
export function filterApiTree(
  tree: ApiTree,
  query: string
): { tree: ApiTree; total: number } {
  const keyword = query.trim().toLowerCase()
  if (!keyword) return { tree, total: 0 }
  const matchesGroup = (name: string): boolean => name.toLowerCase().includes(keyword)
  const matchesRequest = (r: ApiRequestEntry): boolean =>
    [r.name || '', r.url || '', r.method || '', requestNameOf(r.method, r.url)].some((s) =>
      s.toLowerCase().includes(keyword)
    )
  let total = 0
  const walk = (node: ApiGroupNode, inherited: boolean): ApiGroupNode | null => {
    const groupHit = inherited || matchesGroup(node.group.name)
    const items = groupHit ? node.items : node.items.filter(matchesRequest)
    total += items.length
    const children: ApiGroupNode[] = []
    for (const child of node.children) {
      const kept = walk(child, groupHit)
      if (kept) children.push(kept)
    }
    if (!groupHit && items.length === 0 && children.length === 0) return null
    return { group: node.group, children, items }
  }
  const roots: ApiGroupNode[] = []
  for (const node of tree.roots) {
    const kept = walk(node, false)
    if (kept) roots.push(kept)
  }
  const ungrouped = tree.ungrouped.filter(matchesRequest)
  total += ungrouped.length
  return { tree: { roots, ungrouped }, total }
}

export interface ApiBlock {
  groupId?: string
  items: ApiRequestEntry[]
}

/** 摊平成拖拽落点用的显示块（首块固定未分组，其后是分组 DFS 前序） */
export function flattenApiBlocks(tree: ApiTree): ApiBlock[] {
  const blocks: ApiBlock[] = [{ groupId: undefined, items: tree.ungrouped }]
  const walk = (node: ApiGroupNode): void => {
    blocks.push({ groupId: node.group.id, items: node.items })
    for (const child of node.children) walk(child)
  }
  for (const node of tree.roots) walk(node)
  return blocks
}

/** 分组（含自身）的所有子孙分组 id */
export function subtreeOfGroups(groups: ApiGroup[], id: string): Set<string> {
  const out = new Set<string>()
  const byChildren = new Map<string, string[]>()
  for (const g of groups) {
    if (!g.parentId) continue
    const list = byChildren.get(g.parentId) ?? []
    list.push(g.id)
    byChildren.set(g.parentId, list)
  }
  const walk = (gid: string): void => {
    if (out.has(gid)) return
    out.add(gid)
    for (const c of byChildren.get(gid) ?? []) walk(c)
  }
  walk(id)
  return out
}

/** 分组子树（含自身）直接 / 间接拥有的请求总数（删除确认文案用） */
export function countSubtreeRequests(
  groups: ApiGroup[],
  requests: ApiRequestEntry[],
  id: string
): number {
  const subtree = subtreeOfGroups(groups, id)
  return requests.filter((r) => r.groupId && subtree.has(r.groupId)).length
}
