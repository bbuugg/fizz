/**
 * 文件面板的正文搜索：把 `WorkspaceBackend.search` 的命中整理成接口形状。
 *
 * 查询按**字面量**处理（正则元字符全部转义）、不区分大小写 —— 文件面板的搜索框不是
 * 正则输入框。本地走随包 ripgrep，远端工作区走 ssh 上的 `rg --json`，忽略规则由
 * backend 自己施加（与 Agent 的 grep 工具同一个底层）。
 */
import type { FsContentSearchResult } from '@fizz/contracts/agent-api'
import type { WorkspaceBackend } from '@fizz/contracts/workspace'

/** 一次搜索最多返回的命中**行数**（不是文件数） */
export const CONTENT_SEARCH_LIMIT = 200
/** 搜索词长度上限：再长就不像「找个东西」了 */
export const CONTENT_SEARCH_MAX_QUERY_CHARS = 200
/** 与 `files/read/route.ts` 的 MAX_READ_BYTES 对齐：搜到的文件都得能打开 */
export const CONTENT_SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024

export interface ContentSearchOptions {
  /** 搜索起点（相对工作区根，'' = 根） */
  subPath?: string
  /** 命中行上限（内部还会夹到 `CONTENT_SEARCH_LIMIT`） */
  limit?: number
  maxFileBytes?: number
}

/** 把字面量搜索词变成「只匹配它自己」的正则（`a.b` 不能命中 `axb`） */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function searchWorkspaceContent(
  backend: WorkspaceBackend,
  query: string,
  options: ContentSearchOptions = {}
): Promise<FsContentSearchResult> {
  const needle = query.trim()
  if (!needle) return { files: [] }
  const limit = Math.min(
    CONTENT_SEARCH_LIMIT,
    Math.max(1, Math.floor(options.limit ?? CONTENT_SEARCH_LIMIT))
  )
  const files = await backend.search({
    pattern: escapeRegExp(needle),
    caseInsensitive: true,
    subPath: options.subPath ?? '',
    context: 0,
    maxResults: limit,
    maxFileBytes: options.maxFileBytes ?? CONTENT_SEARCH_MAX_FILE_BYTES,
    ignore: await backend.ignoreChecker()
  })
  let hits = 0
  for (const file of files) hits += file.hits.length
  return {
    files: files.map((file) => ({
      path: file.file,
      hits: file.hits.map((hit) => ({ line: hit.line, text: hit.text }))
    })),
    ...(hits >= limit ? { truncated: true } : {})
  }
}
