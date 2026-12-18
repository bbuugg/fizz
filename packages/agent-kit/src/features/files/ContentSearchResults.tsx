/**
 * 文件面板的正文搜索结果列表。
 *
 * 按文件分组：文件行显示相对路径与命中数，命中行显示行号与片段（关键字高亮）。
 * 每文件最多列 `MAX_HITS_PER_FILE` 行 —— 单个文件命中太多会把其它文件挤出屏幕，
 * 剩下的用一行「还有 N 处」交代。点击命中由调用方负责打开文件并定位。
 *
 * 高亮用的 `query` 必须是**产出当前结果的查询**（不是输入框里正在防抖的新值）。
 */
import type { ReactNode } from 'react'
import { Loader2, Search } from 'lucide-react'
import { AutoHideScrollbar } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { FileTypeIcon } from '@fizz/agent-kit/features/files/FileTreeRow'
import type {
  FsContentSearchFile,
  FsContentSearchHit,
  FsContentSearchResult
} from '@fizz/contracts/agent-api'

const MAX_HITS_PER_FILE = 5

/** 把一行里所有不区分大小写的命中包成 `<mark>`；没有命中就原样返回 */
function highlight(text: string, query: string): ReactNode {
  const needle = query.toLocaleLowerCase()
  if (!needle) return text
  const lower = text.toLocaleLowerCase()
  const parts: ReactNode[] = []
  let from = 0
  let idx = lower.indexOf(needle)
  while (idx >= 0) {
    if (idx > from) parts.push(text.slice(from, idx))
    parts.push(
      <mark key={idx} className="rounded bg-amber-500/30 px-0.5 text-inherit">
        {text.slice(idx, idx + query.length)}
      </mark>
    )
    from = idx + query.length
    idx = lower.indexOf(needle, from)
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts.length > 0 ? parts : text
}

export function ContentSearchResults({
  query,
  result,
  loading,
  onOpen
}: {
  query: string
  result: FsContentSearchResult | null
  loading: boolean
  onOpen: (file: FsContentSearchFile, hit: FsContentSearchHit) => void
}) {
  const t = useT()
  const totalHits = result?.files.reduce((n, file) => n + file.hits.length, 0) ?? 0

  return (
    <AutoHideScrollbar className="min-h-0 flex-1 overflow-auto">
      {loading ? (
        <div className="flex items-center gap-1.5 px-3 py-3 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t('正在搜索…')}
        </div>
      ) : !result || result.files.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-3 py-8 text-center text-sm text-muted-foreground">
          <Search className="size-6 opacity-40" />
          {t('未找到包含该内容的文件')}
        </div>
      ) : (
        <>
          <div className="px-3 py-2 text-xs text-muted-foreground">
            {t('{files} 个文件 · {hits} 处', { files: result.files.length, hits: totalHits })}
            {result.truncated && (
              <div className="mt-0.5 text-amber-600/90 dark:text-amber-400/90">
                {t('结果较多，仅显示前 {count} 处', { count: totalHits })}
              </div>
            )}
          </div>
          <div className="flex flex-col pb-2">
            {result.files.map((file) => {
              const shown = file.hits.slice(0, MAX_HITS_PER_FILE)
              const rest = file.hits.length - shown.length
              return (
                <div key={file.path} className="border-b border-border/40 last:border-b-0">
                  <button
                    type="button"
                    title={file.path}
                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left hover:bg-foreground/5"
                    onClick={() => file.hits[0] && onOpen(file, file.hits[0])}
                  >
                    <FileTypeIcon name={file.path.split('/').pop() ?? file.path} />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">{file.path}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{file.hits.length}</span>
                  </button>
                  {shown.map((hit) => (
                    <button
                      key={`${file.path}:${hit.line}`}
                      type="button"
                      title={hit.text}
                      className="flex w-full items-baseline gap-2 py-1 pl-7 pr-2 text-left hover:bg-foreground/5"
                      onClick={() => onOpen(file, hit)}
                    >
                      <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {hit.line}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                        {highlight(hit.text, query)}
                      </span>
                    </button>
                  ))}
                  {rest > 0 && (
                    <div className="py-1 pl-[4.5rem] pr-2 text-xs text-muted-foreground">
                      {t('还有 {count} 处', { count: rest })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </AutoHideScrollbar>
  )
}
