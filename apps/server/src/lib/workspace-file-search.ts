/**
 * 工作区文件名搜索：输入区 `@` 点名浮层的服务端。
 *
 * 这里只剩**纯匹配**：数据源是 `workspace-file-index.ts` 的常驻清单（一次列举、多次按键
 * 复用）。所以本文件不需要 `readDir` / SSH，能直接单测；真正的磁盘代价全在索引那一侧。
 *
 * 匹配口径（与文件树的忽略规则一致，`node_modules` / `dist` 里的东西不会挤满结果）：
 * - 查询里带 `/` → 按**相对路径**子串匹配（`src/api/` 就是精确到目录）；
 * - 否则 → 按**文件名**做子序列匹配（`evreg` 能命中 `EventRegistration.php`），
 *   分数照顾「匹配起点靠前 + 跳字少 + 文件名短」；
 * - 查询为空 = 列最浅的一批文件（刚敲下 `@` 时给一片可选的东西）。
 */
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
import type { FsSearchHit, FsSearchResult } from '@fizz/contracts/agent-api'
import { buildWorkspaceFileIndex, getWorkspaceFileIndex } from './workspace-file-index'

/** 单次搜索最多往回多少条命中（浮层最多也就展示这么多） */
export const FILE_SEARCH_LIMIT = 50

export interface WorkspaceFileSearchOptions {
  /** 少要几条（仍受 `FILE_SEARCH_LIMIT` 封顶） */
  limit?: number
  /**
   * 索引缓存的键（**工作区 id**）。不给 = 现列一次、不进缓存（单测 / 一次性调用）。
   * 远端两个主机的根路径可能一模一样，所以键不能拿 `kind + root` 凑。
   */
  cacheKey?: string
}

/** 文件名越短越靠前：`config.js` 应该压过 `config.schema.generated.js` */
function lengthPenalty(value: string, query: string): number {
  return Math.min(64, Math.max(0, value.length - query.length))
}

/**
 * 子序列打分：`query` 的每个字符按顺序出现在 `value` 里就算命中，返回越小越靠前。
 *
 * 与「只认子串」的区别是能跨字符命中（`evreg` → `EventRegistration.php`），这正是
 * 敲一半就想看到结果的关键。不命中返回 `null`。
 */
export function scoreSubsequence(value: string, query: string): number | null {
  if (!query) return 0
  let matched = 0
  let first = -1
  let previous = -1
  let gap = 0
  for (let i = 0; i < value.length && matched < query.length; i++) {
    if (value[i] !== query[matched]) continue
    if (first < 0) first = i
    if (previous >= 0) gap += i - previous - 1
    previous = i
    matched += 1
  }
  if (matched < query.length) return null
  const span = previous - first + 1 - query.length
  return first * 2 + gap * 3 + span + lengthPenalty(value, query)
}

/** 路径层数（`a.php` = 0，`src/a.php` = 1）：同分优先浅的 */
function depthOf(path: string): number {
  let depth = 0
  for (let i = 0; i < path.length; i++) if (path[i] === '/') depth += 1
  return depth
}

/** 一条命中的分数；`null` = 不匹配。`needle` 必须是已 trim + 小写的查询 */
export function scoreHit(hit: FsSearchHit, needle: string): number | null {
  // 带 `/` 的查询是「明确在说路径」，退回子串匹配：子序列会让 `src/api/` 也匹配
  // `src/application/…`（中间多跳几个字符），路径查询要的是精确
  if (needle.includes('/')) {
    const at = hit.path.toLowerCase().indexOf(needle)
    return at < 0 ? null : at * 2 + lengthPenalty(hit.path, needle)
  }
  return scoreSubsequence(hit.name.toLowerCase(), needle)
}

interface Scored {
  hit: FsSearchHit
  score: number
  depth: number
}

/**
 * 在清单上排序取前 `limit` 条。
 *
 * `indexTruncated` 来自索引：清单本身不全时，即使这一页装满也不能说「就这些」。
 */
export function rankWorkspaceFiles(
  entries: readonly FsSearchHit[],
  query: string,
  limit = FILE_SEARCH_LIMIT,
  indexTruncated = false
): FsSearchResult {
  const max = Math.max(1, Math.min(FILE_SEARCH_LIMIT, limit))
  const needle = query.trim().toLowerCase()
  const scored: Scored[] = []
  if (!needle) {
    for (const hit of entries) scored.push({ hit, score: 0, depth: depthOf(hit.path) })
  } else {
    for (const hit of entries) {
      const score = scoreHit(hit, needle)
      if (score !== null) scored.push({ hit, score, depth: depthOf(hit.path) })
    }
  }
  // 同分决胜用**码点比较**而不是 `localeCompare`：宽查询（`e`）能匹配上万条，
  // 排序要跑几十万次比较，`localeCompare` 走 ICU 比直接比字符串慢一个量级
  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score
    if (a.depth !== b.depth) return a.depth - b.depth
    // 同层同分时目录在前：敲 `src` 时那枚文件夹就是用户要找的东西，
    // 不该被同名/同前缀的文件（`src.md`、`src-map.ts`）挤到下面
    const aDir = a.hit.kind === 'dir' ? 0 : 1
    const bDir = b.hit.kind === 'dir' ? 0 : 1
    if (aDir !== bDir) return aDir - bDir
    return a.hit.path < b.hit.path ? -1 : a.hit.path > b.hit.path ? 1 : 0
  })
  const page = scored.slice(0, max)
  const truncated = indexTruncated || scored.length > page.length
  return {
    entries: page.map((item) => item.hit),
    ...(truncated ? { truncated: true } : {})
  }
}

/**
 * 按文件名搜索工作区里的文件。
 *
 * 一次列举 + 内存匹配：按键延迟由「走一遍磁盘」降到「扫一遍字符串」。
 */
export async function searchWorkspaceFiles(
  backend: WorkspaceBackend,
  query: string,
  options: WorkspaceFileSearchOptions = {}
): Promise<FsSearchResult> {
  const limit = options.limit ?? FILE_SEARCH_LIMIT
  const index = options.cacheKey
    ? await getWorkspaceFileIndex(backend, options.cacheKey)
    : await buildWorkspaceFileIndex(backend)
  return rankWorkspaceFiles(index.entries, query, limit, index.truncated)
}
