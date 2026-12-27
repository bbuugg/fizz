/**
 * 工作区文件名搜索：输入区 `@` 点名浮层的服务端。
 *
 * 优先匹配 `workspace-file-index.ts` 的常驻清单。明确的路径未命中时通过工作区后端
 * 直查，模糊搜索没有结果时再限频刷新清单。
 *
 * 匹配口径（与文件树的忽略规则一致，`node_modules` / `dist` 里的东西不会挤满结果）：
 * - 查询含 `*` / `?` / `[` / `{` → glob：带 `/` 锚定工作区相对路径，否则匹配任意层级文件名；
 *   `*` 不跨目录，`**` 跨零层或多层，支持字符集合与花括号分支；
 *   末段为纯文本时按前缀补全（例如末段 `inde` 自动补成 `inde*`）；
 * - 普通查询里带 `/` → 按**相对路径**子串匹配（`src/api/` 就是精确到目录）；
 * - 否则 → 按**文件名**做子序列匹配（`evreg` 能命中 `EventRegistration.php`），
 *   分数照顾「匹配起点靠前 + 跳字少 + 文件名短」；
 * - 查询为空 = 列最浅的一批文件（刚敲下 `@` 时给一片可选的东西）。
 */
import { Minimatch } from 'minimatch'
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
import type { FsSearchHit, FsSearchResult } from '@fizz/contracts/agent-api'
import { buildWorkspaceFileIndex, getWorkspaceFileIndex, refreshOnMiss } from './workspace-file-index'

/** 单次搜索最多往回多少条命中（浮层最多也就展示这么多） */
export const FILE_SEARCH_LIMIT = 50

export interface WorkspaceFileSearchOptions {
  /** 少要几条（仍受 `FILE_SEARCH_LIMIT` 封顶） */
  limit?: number
  kind?: 'file' | 'dir'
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

const hasGlob = (query: string): boolean => /[*?\[{]/.test(query)

/** 每次查询只编译一次；不开 extglob / 顶层否定，避免普通路径意外变成高级表达式。 */
function globMatcher(query: string): Minimatch | null {
  // 查询来自不可信输入，限制长度与分支展开量，不能让交互搜索放大成巨量分支。
  if (query.length > 4096) return null
  try {
    const matcher = new Minimatch(query, {
      dot: true,
      nocase: true,
      matchBase: !query.includes('/'),
      nocomment: true,
      nonegate: true,
      noext: true,
      braceExpandMax: 64,
      maxGlobstarRecursion: 64
    })
    // 库在展开上限处截断；不能把截断后的部分模式冒充完整查询结果。
    return matcher.globSet.length >= 64 ? null : matcher
  } catch {
    // 输入中间态或超出复杂度限制的模式都不能把搜索接口打成 500。
    return null
  }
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
  const glob = hasGlob(needle)
  // 这是输入补全而非命令行过滤：中间目录可用 glob，末段纯文本不必输完整。
  // 末段已有通配符时尊重显式规则，不能把 `index.?` 扩成 `index.?*`。
  const tail = needle.slice(needle.lastIndexOf('/') + 1)
  const pattern = glob && !hasGlob(tail) ? `${needle}*` : needle
  const matcher = glob ? globMatcher(pattern) : null
  const scored: Scored[] = []
  if (!needle) {
    for (const hit of entries) scored.push({ hit, score: 0, depth: depthOf(hit.path) })
  } else {
    for (const hit of entries) {
      const score = glob
        ? (matcher?.match(hit.path) ? hit.path.length : null)
        : scoreHit(hit, needle)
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
    ...(truncated ? { truncated: true } : {}),
    ...(indexTruncated ? { indexTruncated: true } : {})
  }
}

/** 查询统一为工作区相对路径。保留尾斜杠，`src/api/` 仍只列目录里的内容。 */
function relativeQuery(root: string, query: string): string | null {
  let path = query.trim().replace(/\\/g, '/')
  if (/[\0\r\n]/.test(path)) return null
  if (/^(?:[a-z]:)?\//i.test(path)) {
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '')
    const windows = /^[a-z]:/i.test(base) || base.startsWith('//')
    const prefix = path.slice(0, base.length)
    if (windows ? prefix.toLowerCase() !== base.toLowerCase() : prefix !== base) return null
    if (path.length > base.length && path[base.length] !== '/') return null
    path = path.slice(base.length)
  }
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) return null
      parts.pop()
    } else {
      if (/^[a-z]:/i.test(part)) return null
      parts.push(part)
    }
  }
  return parts.join('/') + (parts.length && path.endsWith('/') ? '/' : '')
}

/** 直查也走工作区边界和忽略规则。路径可能是刚由外部 Agent 写入、还没进清单的文件。 */
async function lookupPath(backend: WorkspaceBackend, path: string): Promise<FsSearchHit | null> {
  const ignore = await backend.ignoreChecker()
  // 和逐目录遍历一致，被剪掉的父目录不能通过完整路径重新进入结果。
  for (let end = path.indexOf('/'); end > 0; end = path.indexOf('/', end + 1)) {
    if (ignore(path.slice(0, end), true)) return null
  }
  if (ignore(path, false)) return null
  let absolute: string
  try {
    absolute = backend.resolve(path)
  } catch {
    return null
  }
  const stat = await backend.stat(absolute)
  if (!stat || (stat.type !== 'file' && stat.type !== 'dir')) return null
  if (stat.type === 'dir' && ignore(path, true)) return null
  return { path, name: backend.basename(absolute), kind: stat.type }
}

export async function searchWorkspaceFiles(
  backend: WorkspaceBackend,
  query: string,
  options: WorkspaceFileSearchOptions = {}
): Promise<FsSearchResult> {
  const needle = relativeQuery(backend.root, query)
  if (needle === null) return { entries: [] }
  const limit = Math.max(1, Math.min(options.limit ?? FILE_SEARCH_LIMIT, FILE_SEARCH_LIMIT))
  const cached = options.cacheKey ? await getWorkspaceFileIndex(backend, options.cacheKey) : undefined
  const index = cached ?? await buildWorkspaceFileIndex(backend)
  // 先按类型筛选再取前 N 条，避免大量同名文件挤掉目录（反之亦然）。
  // 补全到已知目录后限定搜索范围，避免同名嵌套目录挤占结果。
  const glob = hasGlob(needle)
  const prefix = needle.slice(0, needle.lastIndexOf('/'))
  const rank = (snapshot: typeof index) => {
    const scoped = !glob && needle.includes('/') && snapshot.entries.some(hit => hit.kind === 'dir' && hit.path === prefix)
    const entries = snapshot.entries.filter(hit =>
      (!options.kind || hit.kind === options.kind) && (!scoped || hit.path.startsWith(`${prefix}/`))
    )
    return rankWorkspaceFiles(entries, needle, limit, snapshot.truncated)
  }
  const result = rank(index)
  if (!needle) return result

  // 普通模糊词命中时不为每个字符增加 SSH 往返。显式路径应优先于同名后缀或相似结果。
  const explicit = /[\\/]/.test(query) || needle.includes('.')
  if (!glob && !needle.endsWith('/') && (explicit || !result.entries.length) &&
      !result.entries.some(hit => hit.path === needle)) {
    const exact = await lookupPath(backend, needle)
    if (exact && (!options.kind || exact.kind === options.kind)) {
      result.entries.unshift(exact)
      if (result.entries.length > limit) {
        result.entries.pop()
        result.truncated = true
      }
      return result
    }
  }
  if (!result.entries.length && cached && options.cacheKey) {
    const refreshed = await refreshOnMiss(backend, options.cacheKey, cached)
    if (refreshed !== cached) return rank(refreshed)
  }
  return result
}
