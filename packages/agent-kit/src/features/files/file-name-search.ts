/**
 * 文件面板「文件名」搜索的纯函数助手。
 *
 * 服务端 `/files/search` 只收 `q` 与 `limit`（上限 50），不认 `path` 范围参数；
 * 面板的「搜索范围」在客户端按目录前缀再过滤一次（`src` 不会误伤 `src-old/...`）。
 */
import type { FsSearchHit } from '@fizz/contracts/agent-api'
import { normalizeSearchPath } from './content-search-path'

/** 文件名子序列匹配 1 个字符就有意义，不必像正文搜索那样凑够 2 个字符 */
export const MIN_FILE_NAME_SEARCH_LENGTH = 1

export function filterFileNameHitsByScope(
  entries: readonly FsSearchHit[],
  scope: string
): FsSearchHit[] {
  const dir = normalizeSearchPath(scope)
  if (!dir) return [...entries]
  const prefix = `${dir}/`
  return entries.filter((hit) => hit.path === dir || hit.path.startsWith(prefix))
}

/**
 * 文件名里要包 `<mark>` 的字符下标：优先整段子串命中，否则按子序列逐字命中
 * （与服务端 `scoreSubsequence` 口径一致，`fpnl` 也能高亮 `FilesPanel`）。
 */
export function fileNameHighlightIndices(name: string, query: string): number[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const lower = name.toLowerCase()
  const at = lower.indexOf(needle)
  if (at >= 0) return Array.from({ length: needle.length }, (_, i) => at + i)
  const indices: number[] = []
  let from = 0
  for (const ch of needle) {
    const found = lower.indexOf(ch, from)
    if (found < 0) return []
    indices.push(found)
    from = found + 1
  }
  return indices
}
