/**
 * 输入框 `@` 点名的通用数据模型。
 *
 * 点名不再只认文件：各来源（文件 / 技能 / 以后更多）实现 `MentionProvider`，
 * 搜索时并行取结果混装进同一个列表，由 `kind` 决定图标、插入节点形态和点击行为。
 */
export type MentionKind = 'file' | 'dir' | 'skill'

export interface MentionItem {
  /** 列表里的稳定 key（providerId + 业务 id） */
  key: string
  kind: MentionKind
  /** 业务 id：文件/目录 = 工作区相对路径；技能 = 技能名（模型 skill 工具按名字读） */
  id: string
  /** 展示名：文件名 / 目录名 / 技能名 */
  label: string
  /** 副标题：目录路径 / 技能描述 */
  description?: string
  /** 来源 provider id */
  providerId: string
  /** 技能来源（builtin / workspace / user / agents / custom），用于展示 */
  source?: string
}

export interface MentionSearchResult {
  entries: MentionItem[]
  truncated?: boolean
  indexTruncated?: boolean
}

export const mentionPrefixes = { file: 'File:', dir: 'Folder:', skill: 'Skill:' } as const
export const mentionKinds = Object.keys(mentionPrefixes) as MentionKind[]

/** query 不含 @；只认完整的类型前缀，路径中的其它冒号保持原样。 */
export function parseMentionQuery(query: string) {
  const kind = mentionKinds.find(k => query.toLowerCase().startsWith(mentionPrefixes[k].toLowerCase()))
  return { kind, keyword: kind ? query.slice(mentionPrefixes[kind].length) : query }
}

export function toggleMentionKind(query: string, next: MentionKind): string {
  const { kind, keyword } = parseMentionQuery(query)
  return `@${kind === next ? '' : mentionPrefixes[next]}${keyword}`
}

export function mentionInputToken(query: string, item: MentionItem | MentionKind, tab: boolean): string | null {
  if (typeof item === 'string') return toggleMentionKind(query, item)
  if (!tab || item.kind !== 'dir') return null
  // 目录补全退出 Folder: 筛选；特殊路径避免空格、@ 或类型前缀截断点名词。
  const path = item.id
  return /[\s@%]/.test(path) || parseMentionQuery(path).kind
    ? `@./${path.split('/').map(encodeURIComponent).join('/')}/`
    : `@${path}/`
}

export interface MentionProvider {
  id: string
  kinds: MentionKind[]
  search(query: string, kind?: MentionKind): Promise<MentionSearchResult>
}

/** 合并多个来源的命中：按各来源内部排名交错，按 key 去重，超出上限截断。 */
export function mergeMentionResults(
  results: MentionSearchResult[],
  limit = 50
): MentionSearchResult {
  const seen = new Set<string>()
  const entries: MentionItem[] = []
  let truncated = results.some(result => result.truncated)
  const indexTruncated = results.some(result => result.indexTruncated)
  const rows = Math.max(0, ...results.map(result => result.entries.length))
  for (let i = 0; i < rows; i++) {
    for (const result of results) {
      const item = result.entries[i]
      if (!item) continue
      if (seen.has(item.key)) continue
      seen.add(item.key)
      if (entries.length >= limit) {
        truncated = true
        continue
      }
      entries.push(item)
    }
  }
  return {
    entries,
    ...(truncated ? { truncated: true } : {}),
    ...(indexTruncated ? { indexTruncated: true } : {})
  }
}

/** 并行搜索所有 provider；单个来源失败不影响其它来源，全部失败才抛错触发重试。 */
export async function searchMentionProviders(
  providers: MentionProvider[],
  query: string
): Promise<MentionSearchResult> {
  const { kind, keyword } = parseMentionQuery(query)
  const isPath = !kind && keyword.includes('/')
  const sources = providers.filter(provider => kind ? provider.kinds.includes(kind)
    : !isPath || provider.kinds.some(k => k === 'file' || k === 'dir'))
  let term = keyword
  if (isPath && keyword.startsWith('./')) {
    try { term = decodeURIComponent(keyword) } catch { /* 尚未输入完整的转义序列 */ }
  }
  const results = await Promise.allSettled(sources.map(provider => provider.search(term, kind)))
  const fulfilled: MentionSearchResult[] = []
  let firstError: unknown
  for (const result of results) {
    if (result.status === 'fulfilled') {
      const value = result.value
      fulfilled.push(kind ? { ...value, entries: value.entries.filter(item => item.kind === kind) } : value)
    }
    else if (firstError === undefined) firstError = result.reason
  }
  if (fulfilled.length === 0 && results.length > 0) throw firstError
  const merged = mergeMentionResults(fulfilled)
  // 有来源失败且其它来源也没给出任何结果时，把失败抛给调用方（显示重试）
  if (merged.entries.length === 0 && firstError !== undefined) throw firstError
  return merged
}
