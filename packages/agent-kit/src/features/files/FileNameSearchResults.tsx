/**
 * 文件面板的文件名搜索结果列表。
 *
 * 文件点击后直接打开；目录点击后收起搜索并在文件树里展开定位到它。
 * 高亮用的 `query` 必须是**产出当前结果**的查询（不是输入框里正在防抖的新值）。
 */
import type { ReactNode } from 'react'
import { Loader2, Search } from 'lucide-react'
import { AutoHideScrollbar } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { mentionDirOf } from '@fizz/agent-kit/shared/lib/file-mentions'
import { FileTypeIcon } from '@fizz/agent-kit/features/files/FileTreeRow'
import { fileNameHighlightIndices } from '@fizz/agent-kit/features/files/file-name-search'
import type { FsSearchHit, FsSearchResult } from '@fizz/contracts/agent-api'

function highlightName(name: string, query: string): ReactNode {
  const indices = fileNameHighlightIndices(name, query)
  if (indices.length === 0) return name
  const parts: ReactNode[] = []
  let cursor = 0
  let runStart = indices[0]!
  for (let i = 1; i <= indices.length; i++) {
    const idx = indices[i]
    if (idx !== undefined && idx === indices[i - 1]! + 1) continue
    if (runStart > cursor) parts.push(name.slice(cursor, runStart))
    parts.push(
      <mark key={runStart} className="rounded bg-amber-500/30 px-0.5 text-inherit">
        {name.slice(runStart, indices[i - 1]! + 1)}
      </mark>
    )
    if (idx !== undefined) runStart = idx
    cursor = indices[i - 1]! + 1
  }
  if (cursor < name.length) parts.push(name.slice(cursor))
  return parts
}

export function FileNameSearchResults({
  query,
  result,
  loading,
  onOpenFile,
  onOpenDir
}: {
  query: string
  result: FsSearchResult | null
  loading: boolean
  onOpenFile: (hit: FsSearchHit) => void
  onOpenDir: (hit: FsSearchHit) => void
}) {
  const t = useT()
  const count = result?.entries.length ?? 0

  return (
    <AutoHideScrollbar className="min-h-0 flex-1 overflow-auto">
      {loading ? (
        <div className="flex items-center gap-1.5 px-3 py-3 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t('正在搜索…')}
        </div>
      ) : !result || result.entries.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-3 py-8 text-center text-sm text-muted-foreground">
          <Search className="size-6 opacity-40" />
          {t('未找到匹配的文件或文件夹')}
        </div>
      ) : (
        <>
          <div className="px-3 py-2 text-xs text-muted-foreground">
            {t('{count} 个结果', { count })}
            {result.truncated && (
              <div className="mt-0.5 text-amber-600/90 dark:text-amber-400/90">
                {t('结果较多，仅显示前 {count} 条', { count })}
              </div>
            )}
          </div>
          <div className="flex flex-col pb-2">
            {result.entries.map((hit) => {
              const dir = mentionDirOf(hit.path)
              return (
                <button
                  key={`${hit.kind}:${hit.path}`}
                  type="button"
                  title={hit.path}
                  className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-foreground/5"
                  onClick={() => (hit.kind === 'dir' ? onOpenDir(hit) : onOpenFile(hit))}
                >
                  <FileTypeIcon name={hit.name} kind={hit.kind} />
                  <span className="max-w-48 shrink-0 truncate text-sm text-foreground">
                    {highlightName(hit.name, query)}
                    {hit.kind === 'dir' && <span className="text-muted-foreground">/</span>}
                  </span>
                  {dir && (
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{dir}</span>
                  )}
                </button>
              )
            })}
          </div>
        </>
      )}
    </AutoHideScrollbar>
  )
}
