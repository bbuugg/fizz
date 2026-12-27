/**
 * 接口调试插件的数据导入 / 导出处理器（`ctx.dataTransfer`）：
 * - `collections`：分组 + 已保存请求（按 id 合并，导入时清理悬挂引用并剥掉文件字段内容）；
 * - `history`：请求历史（按 id 去重，按时间倒序合并并裁剪到历史上限）。
 *
 * 导出数据只包含插件自己在 `api-data.json` 里保存的内容；请求头 / 请求体可能带令牌等敏感信息，
 * 由界面声明里的说明提示用户自行确认。
 */
import type {
  ApiBodyType,
  ApiData,
  ApiFormField,
  ApiGroup,
  ApiHeaderPair,
  ApiHistoryEntry,
  ApiProtocol,
  ApiRequestEntry
} from '../shared/types'

export interface ApiTransferDeps {
  load: () => Promise<ApiData>
  persist: () => Promise<void>
  emitChanged: () => void
  historyLimit: number
}

const BODY_TYPES: readonly ApiBodyType[] = ['none', 'raw', 'x-www-form-urlencoded', 'form-data']

function asObj(v: unknown): Record<string, any> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function timestamp(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function pickBodyType(v: unknown): ApiBodyType | undefined {
  return typeof v === 'string' && (BODY_TYPES as readonly string[]).includes(v) ? (v as ApiBodyType) : undefined
}

function sanitizePairs(raw: unknown): ApiHeaderPair[] {
  if (!Array.isArray(raw)) return []
  const out: ApiHeaderPair[] = []
  for (const item of raw) {
    const o = asObj(item)
    if (!o) continue
    out.push({
      key: asStr(o.key),
      value: asStr(o.value),
      ...(typeof o.enabled === 'boolean' ? { enabled: o.enabled } : {})
    })
  }
  return out
}

function sanitizeFormFields(raw: unknown): ApiFormField[] {
  if (!Array.isArray(raw)) return []
  const out: ApiFormField[] = []
  for (const item of raw) {
    const o = asObj(item)
    if (!o) continue
    const isFile = o.isFile === true
    const fileName = asStr(o.fileName)
    out.push({
      key: asStr(o.key),
      value: asStr(o.value),
      ...(isFile ? { isFile: true } : {}),
      ...(isFile && fileName ? { fileName } : {}),
      ...(typeof o.enabled === 'boolean' ? { enabled: o.enabled } : {})
    })
  }
  return out
}

function stripFormFileData(fields: ApiFormField[] | undefined): ApiFormField[] | undefined {
  if (!Array.isArray(fields)) return undefined
  return fields.map(({ dataBase64: _drop, ...rest }) => rest)
}

function sanitizeGroup(raw: unknown, now: number): ApiGroup | null {
  const g = asObj(raw)
  if (!g) return null
  const id = asStr(g.id).trim()
  const name = asStr(g.name).trim()
  if (!id || !name) return null
  const createdAt = timestamp(g.createdAt, now)
  const updatedAt = timestamp(g.updatedAt, createdAt)
  const parentId = asStr(g.parentId).trim()
  return {
    id,
    name,
    ...(parentId && parentId !== id ? { parentId } : {}),
    createdAt,
    updatedAt
  }
}

function sanitizeRequest(raw: unknown, now: number): ApiRequestEntry | null {
  const r = asObj(raw)
  if (!r) return null
  const id = asStr(r.id).trim()
  if (!id) return null
  const protocol: ApiProtocol = r.protocol === 'ws' ? 'ws' : 'http'
  const bodyType = pickBodyType(r.bodyType)
  const groupId = asStr(r.groupId).trim()
  const createdAt = timestamp(r.createdAt, now)
  const updatedAt = timestamp(r.updatedAt, createdAt)
  return {
    id,
    name: asStr(r.name).trim(),
    method: protocol === 'ws' ? 'WS' : asStr(r.method).trim().toUpperCase() || 'GET',
    url: asStr(r.url).trim(),
    headers: sanitizePairs(r.headers),
    body: asStr(r.body),
    ...(bodyType ? { bodyType } : {}),
    bodyUrlencoded: sanitizePairs(r.bodyUrlencoded),
    bodyFormFields: sanitizeFormFields(r.bodyFormFields),
    protocol,
    ...(Array.isArray(r.subprotocols) ? { subprotocols: r.subprotocols.map((x) => String(x)) } : {}),
    ...(typeof r.rejectUnauthorized === 'boolean' ? { rejectUnauthorized: r.rejectUnauthorized } : {}),
    ...(groupId ? { groupId } : {}),
    createdAt,
    updatedAt
  }
}

function sanitizeHistory(raw: unknown, now: number): ApiHistoryEntry | null {
  const h = asObj(raw)
  if (!h) return null
  const id = asStr(h.id).trim()
  if (!id) return null
  const bodyType = pickBodyType(h.bodyType)
  return {
    id,
    method: asStr(h.method).trim().toUpperCase() || 'GET',
    url: asStr(h.url),
    headers: sanitizePairs(h.headers),
    body: asStr(h.body),
    ...(bodyType ? { bodyType } : {}),
    bodyUrlencoded: sanitizePairs(h.bodyUrlencoded),
    bodyFormFields: sanitizeFormFields(h.bodyFormFields),
    status: typeof h.status === 'number' && Number.isFinite(h.status) ? h.status : 0,
    statusText: asStr(h.statusText),
    timeMs: typeof h.timeMs === 'number' && Number.isFinite(h.timeMs) ? h.timeMs : 0,
    at: timestamp(h.at, now)
  }
}

/** 去掉导入后指向不存在父分组的引用，并断开循环父子关系 */
function fixGroupHierarchy(groups: ApiGroup[], touched: Set<string>): void {
  const byId = new Map(groups.map((g) => [g.id, g]))
  for (const group of groups) {
    if (!touched.has(group.id)) continue
    if (group.parentId && !byId.has(group.parentId)) {
      delete group.parentId
      continue
    }
    const seen = new Set<string>([group.id])
    let cursor = group.parentId
    while (cursor) {
      if (seen.has(cursor)) {
        delete group.parentId
        break
      }
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId
    }
  }
}

function exportCollections(current: ApiData) {
  const groups = current.groups.map((g) => ({ ...g }))
  const requests = current.requests.map((r) => ({
    ...r,
    ...(r.bodyFormFields ? { bodyFormFields: stripFormFileData(r.bodyFormFields) ?? [] } : {})
  }))
  return {
    data: { groups, requests },
    itemCount: groups.length + requests.length,
    summary: `${groups.length} 个分组 · ${requests.length} 个请求`
  }
}

async function importCollections(payload: unknown, deps: ApiTransferDeps) {
  const p = asObj(payload)
  if (!p || (!Array.isArray(p.groups) && !Array.isArray(p.requests))) {
    throw new Error('数据格式无效：需要 groups 与 requests 数组')
  }
  const current = await deps.load()
  const now = Date.now()
  let added = 0
  let updated = 0
  let skipped = 0

  const groupById = new Map(current.groups.map((g) => [g.id, g]))
  const touchedGroups = new Set<string>()
  for (const raw of Array.isArray(p.groups) ? p.groups : []) {
    const group = sanitizeGroup(raw, now)
    if (!group) {
      skipped++
      continue
    }
    const existing = groupById.get(group.id)
    if (existing) {
      Object.assign(existing, group, { updatedAt: now })
      if (!group.parentId) delete existing.parentId
      updated++
    } else {
      const created = { ...group, updatedAt: now }
      current.groups.push(created)
      groupById.set(created.id, created)
      added++
    }
    touchedGroups.add(group.id)
  }
  fixGroupHierarchy(current.groups, touchedGroups)
  const groupIds = new Set(current.groups.map((g) => g.id))

  const requestById = new Map(current.requests.map((r) => [r.id, r]))
  for (const raw of Array.isArray(p.requests) ? p.requests : []) {
    const request = sanitizeRequest(raw, now)
    if (!request) {
      skipped++
      continue
    }
    if (request.groupId && !groupIds.has(request.groupId)) delete request.groupId
    const existing = requestById.get(request.id)
    if (existing) {
      Object.assign(existing, request, { updatedAt: now })
      if (!request.groupId) delete existing.groupId
      updated++
    } else {
      const created = { ...request, updatedAt: now }
      current.requests.push(created)
      requestById.set(created.id, created)
      added++
    }
  }

  if (added || updated) {
    await deps.persist()
    deps.emitChanged()
  }
  return {
    added,
    updated,
    skipped,
    ...(added + updated === 0 ? { message: '没有可导入的新数据' } : {})
  }
}

async function exportHistory(current: ApiData) {
  const history = current.history.map((h) => ({
    ...h,
    ...(h.bodyFormFields ? { bodyFormFields: stripFormFileData(h.bodyFormFields) ?? [] } : {})
  }))
  return {
    data: { history },
    itemCount: history.length,
    summary: `${history.length} 条历史记录`
  }
}

async function importHistory(payload: unknown, deps: ApiTransferDeps) {
  const p = asObj(payload)
  if (!p || !Array.isArray(p.history)) throw new Error('数据格式无效：需要 history 数组')
  const current = await deps.load()
  const now = Date.now()
  const existingIds = new Set(current.history.map((h) => h.id))
  const incoming: ApiHistoryEntry[] = []
  let skipped = 0
  for (const raw of p.history) {
    const entry = sanitizeHistory(raw, now)
    if (!entry) {
      skipped++
      continue
    }
    if (existingIds.has(entry.id)) {
      skipped++
      continue
    }
    existingIds.add(entry.id)
    incoming.push(entry)
  }
  const merged = [...current.history, ...incoming]
    .sort((a, b) => b.at - a.at)
    .slice(0, deps.historyLimit)
  const keptIds = new Set(merged.map((h) => h.id))
  const added = incoming.filter((h) => keptIds.has(h.id)).length
  skipped += incoming.length - added
  if (added > 0) {
    current.history = merged
    await deps.persist()
    deps.emitChanged()
  }
  return {
    added,
    skipped,
    ...(added === 0 ? { message: '没有可导入的新历史记录' } : {})
  }
}

export function registerApiTransfer(ctx: any, deps: ApiTransferDeps): void {
  ctx.dataTransfer.provide('collections', {
    export: async () => exportCollections(await deps.load()),
    import: async (data: unknown) => importCollections(data, deps)
  })
  ctx.dataTransfer.provide('history', {
    export: async () => exportHistory(await deps.load()),
    import: async (data: unknown) => importHistory(data, deps)
  })
}
