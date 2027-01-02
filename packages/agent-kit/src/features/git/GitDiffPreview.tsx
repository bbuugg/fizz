import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Alert, AlertDescription } from '@fizz/ui/alert'
import { Spinner } from '@fizz/ui/spinner'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { parseUnifiedDiff } from '@fizz/agent-kit/shared/lib/diff'
import { FileDiffView } from './FileDiffView'
import { gitPreviewKey, type GitPreviewTarget } from './git-workbench-state'
import { isImageDiffPath } from './image-diff-state'

/** 一次 diff 读取的结果（连同它属于哪个预览目标，切换文件时用来继续展示上一份内容） */
type PreviewData = {
  diff: string
  fingerprint?: string
  truncated?: boolean
  identity: string
  path: string
  deleted?: boolean
  openPath?: string
}

export function GitDiffPreview({ api, workspaceId, repo, target, refreshed, openFile, scrolls, onInsertSnippet, headerStart, headerEnd }: {
  api: NonNullable<AgentApp['api']>; workspaceId: string; repo?: string; target: Exclude<GitPreviewTarget, { kind: 'conflict' }>
  refreshed: number; openFile: (path: string, line?: number) => void; scrolls: Map<string, number>
  /** diff 选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** 预览头部左右两侧的外部操作（返回列表 / 上一文件 / 下一文件），与路径 / 统计 / 工具条合并成一行 */
  headerStart?: ReactNode; headerEnd?: ReactNode
}) {
  const t = useT()
  // `app.api` 每次父渲染都是新对象，不能直接进 effect 依赖（会随父重渲反复拉 diff）
  const apiRef = useRef(api)
  apiRef.current = api
  const apiReady = Boolean(api)
  const key = gitPreviewKey(target)
  const [data, setData] = useState<PreviewData>()
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)
  /** 上一次发起请求的预览目标：换文件时不再清空旧 diff（不闪「读取差异…」），等新结果回来原地替换 */
  const identityRef = useRef('')
  const dataRef = useRef(data)
  dataRef.current = data
  const { kind, path } = target
  const staged = kind === 'local' && target.staged
  const from = kind === 'compare' ? target.from : undefined
  const to = kind === 'compare' ? target.to : undefined
  const openPath = kind === 'local' && target.openPath && !target.deleted ? target.openPath : undefined
  const identity = `${workspaceId}\0${repo ?? '.'}\0${kind}\0${path}\0${staged ? 1 : 0}\0${from ?? ''}\0${to ?? ''}`
  useEffect(() => {
    if (!apiReady) return
    const api = apiRef.current
    if (!api) return
    let disposed = false
    const identityChanged = identityRef.current !== identity
    if (identityChanged) {
      identityRef.current = identity
      // 换文件 / 换对比范围：保留上一份 diff 直到新结果回来，只清掉旧报错
      setError('')
    }
    // 服务端工作台自己补未跟踪文件的全文 diff，并返回块级操作所需的指纹。
    const read = isImageDiffPath(path) ? Promise.resolve({ diff: '' } as import('@fizz/workspace/git').GitWorkbenchResult)
      : api.gitWorkbench(workspaceId, { view: kind === 'compare' ? 'compare' : 'diff', path, staged, from, to }, repo)
    void read.then(value => {
      if (disposed) return
      const next: PreviewData = {
        diff: value.diff ?? '',
        fingerprint: value.fingerprint,
        truncated: value.truncated,
        identity,
        path,
        deleted: target.deleted,
        openPath
      }
      setError('')
      // 同一份目标的静默刷新：内容没变就保留旧对象（引用不变 → FileDiffView 不重算 / 不重高亮 / 不跳滚动）
      setData(prev => prev && prev.identity === identity && prev.diff === next.diff && prev.fingerprint === next.fingerprint &&
        prev.truncated === next.truncated && prev.path === next.path && prev.deleted === next.deleted && prev.openPath === next.openPath
        ? prev : next)
    }).catch(err => {
      if (disposed) return
      // 首次加载或换文件失败才显示错误；同一文件的静默刷新失败保留正在看的 diff
      if (identityChanged || !dataRef.current) setError(String(err))
    })
    return () => { disposed = true }
  }, [apiReady, workspaceId, repo, kind, path, staged, from, to, refreshed, identity, target.deleted, openPath])
  const hunks = useMemo(() => parseUnifiedDiff(data?.diff ?? ''), [data])
  useLayoutEffect(() => {
    // 切文件后旧内容还在屏幕上时不要拿新文件的滚动位置去动它；等新内容落定再恢复对应位置
    if (!data || data.identity !== identity) return
    const el = root.current?.querySelector<HTMLElement>('[data-git-diff-scroll]')
    if (el) el.scrollTop = scrolls.get(key) ?? 0
  }, [data, identity, key, scrolls])
  const fallbackHeader = (title: string) => (
    <div className="flex shrink-0 items-center gap-2 px-2 py-1.5 text-muted-foreground">
      {headerStart}
      <span className="min-w-0 flex-1 truncate" title={title}>{title}</span>
      {headerEnd}
    </div>
  )
  return <div ref={root} onScrollCapture={event => {
    if (!data || data.identity !== identity) return
    if (event.target instanceof HTMLElement && event.target.hasAttribute('data-git-diff-scroll')) scrolls.set(key, event.target.scrollTop)
  }} className="flex min-h-0 min-w-0 flex-1 flex-col">
    {error ? (
      <>
        {fallbackHeader(path)}
        <Alert variant="destructive" className="m-3 w-auto"><AlertDescription>{error}</AlertDescription></Alert>
      </>
    ) : !data ? (
      <>
        {fallbackHeader(path)}
        <div role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Spinner className="size-3.5" aria-hidden="true" />{t('读取差异…')}</div>
      </>
    ) : data.truncated ? (
      <>
        {fallbackHeader(data.path)}
        <Alert className="m-3 w-auto"><AlertDescription>{t('差异过大，请使用外部工具查看；块级操作已禁用。')}</AlertDescription></Alert>
      </>
    ) : (
      <FileDiffView path={data.path} hunks={hunks} toolbar fill rawText={data.diff} highlightPath={data.path} deleted={data.deleted} headerStart={headerStart} headerEnd={headerEnd} onInsertSnippet={onInsertSnippet} onOpenInFiles={data.openPath ? (line) => openFile(data.openPath!, line) : undefined}
        imageSource={{ api, workspaceId, repo, staged, from, to, refreshKey: refreshed }} />
    )}
  </div>
}
