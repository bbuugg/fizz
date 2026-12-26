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

export interface MentionProvider {
  id: string
  search(query: string): Promise<MentionSearchResult>
}

/** 合并多个来源的命中：保留各自顺序，按 key 去重，超出上限截断。 */
export function mergeMentionResults(
  results: MentionSearchResult[],
  limit = 50
): MentionSearchResult {
  const seen = new Set<string>()
  const entries: MentionItem[] = []
  let truncated = false
  let indexTruncated = false
  for (const result of results) {
    if (result.truncated) truncated = true
    if (result.indexTruncated) indexTruncated = true
    for (const item of result.entries) {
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
  const results = await Promise.allSettled(providers.map((provider) => provider.search(query)))
  const fulfilled: MentionSearchResult[] = []
  let firstError: unknown
  for (const result of results) {
    if (result.status === 'fulfilled') fulfilled.push(result.value)
    else if (firstError === undefined) firstError = result.reason
  }
  if (fulfilled.length === 0 && results.length > 0) throw firstError
  const merged = mergeMentionResults(fulfilled)
  // 有来源失败且其它来源也没给出任何结果时，把失败抛给调用方（显示重试）
  if (merged.entries.length === 0 && firstError !== undefined) throw firstError
  return merged
}
