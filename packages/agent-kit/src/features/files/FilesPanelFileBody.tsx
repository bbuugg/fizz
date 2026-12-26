import type { ReactNode } from 'react'
import { File as FileIcon, Files, Loader2 } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { FileContentView } from '@fizz/agent-kit/features/files/FileContentView'
import { FileDiffView } from '@fizz/agent-kit/features/git/FileDiffView'
import type { HtmlPreviewSource } from '@fizz/agent-kit/features/files/FileHtmlPreview'
import type { DiffTab, OpenTab } from '@fizz/agent-kit/features/files/files-panel-types'
import type { FileRevealTarget } from '@fizz/agent-kit/features/files/file-reveal-channel'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import type { GitImageDiffSource } from '@fizz/agent-kit/features/git/GitImageDiffView'
import { isImageDiffPath } from '@fizz/agent-kit/features/git/image-diff-state'

/** 文件面板右侧的文件内容：错误、预览、媒体和 Monaco 编辑器。
 *
 * diff 与整块错误页留在这里；正文渲染交给 `FileContentView` —— 文件管理器的预览 /
 * 编辑弹窗用的是同一份，避免两处对 markdown / html / Monaco 的处理各写一遍。
 */
export function FilesPanelFileBody({
  activeTab,
  diffTab,
  diffHeaderStart,
  onOpenInFiles,
  panelError,
  fileName,
  source,
  wordWrap,
  onWordWrapChange,
  lineNumbers,
  reveal,
  onInsertSnippet,
  onChange,
  onZoom,
  imageSource
}: {
  activeTab: OpenTab | null
  diffTab: DiffTab | null
  diffHeaderStart?: ReactNode
  onOpenInFiles?: (line: number) => void
  panelError: string | null
  fileName: string | null
  source?: HtmlPreviewSource
  wordWrap: 'on' | 'off'
  /** 编辑器里 Alt+Z 改了换行要回传（偏好由调用方持有并落盘） */
  onWordWrapChange?: (wordWrap: 'on' | 'off') => void
  lineNumbers: boolean
  /** 正文搜索点击结果后的定位请求（可选，其它入口不传） */
  reveal?: FileRevealTarget
  /** 右键「添加文本 / 选区到会话」（可选：只有会话里的文件标签会传） */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  onChange: (value: string) => void
  onZoom: (src: string | null) => void
  imageSource?: GitImageDiffSource
}) {
  const t = useT()
  const diffPath = diffTab
    ? diffTab.commit
      ? t('{path}（提交 {short}）', { path: diffTab.commit.label, short: diffTab.commit.short })
      : diffTab.staged
        ? t('{path}（已暂存）', { path: diffTab.path })
        : diffTab.path
    : ''

  if (diffTab) {
    if (imageSource && isImageDiffPath(diffTab.path)) return <div className="min-h-0 flex-1">
      <FileDiffView path={diffPath} highlightPath={diffTab.path} hunks={[]} fill headerStart={diffHeaderStart}
        deleted={diffTab.deleted} onOpenInFiles={onOpenInFiles} imageSource={{ ...imageSource,
          staged: diffTab.staged,
          from: diffTab.commit ? 'FIRST_PARENT' : undefined,
          to: diffTab.commit?.hash,
          refreshKey: `${imageSource.refreshKey ?? ''}:${diffTab.imageRevision ?? 0}`
        }} />
    </div>
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex h-full min-h-0 flex-col">
          {/* 读取 / 报错时也保留同一行文件头，刷新失败后仍可重试。 */}
          {(diffTab.loading || diffTab.error) && (
            <div className="flex shrink-0 items-center gap-2 px-2 py-1 font-mono text-xs text-muted-foreground">
              {diffHeaderStart}
              <span className="min-w-0 flex-1 truncate" title={diffPath}>{diffPath}</span>
            </div>
          )}
          {diffTab.loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> {t('读取 diff…')}
            </div>
          ) : diffTab.error ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-6">
              <div className="max-w-md text-center text-sm text-foreground">
                <FileIcon className="mx-auto mb-2 size-8 opacity-30" />
                {diffTab.error}
              </div>
            </div>
          ) : (
            // 不给外层加 `overflow-auto`：滚动交给 `FileDiffView`（顶栏固定、正文内部滚），
            // 两层滚动容器叠着会让顶栏跟着一起走。
            <div className="min-h-0 flex-1">
              <FileDiffView
                path={diffPath}
                headerStart={diffHeaderStart}
                hunks={diffTab.hunks ?? []}
                deleted={diffTab.deleted}
                toolbar
                fill
                rawText={diffTab.diffText ?? undefined}
                highlightPath={diffTab.path}
                onOpenInFiles={onOpenInFiles}
                onInsertSnippet={onInsertSnippet}
              />
            </div>
          )}
        </div>
      </div>
    )
  }

  if (panelError) {
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex h-full items-center justify-center px-6">
          <div className="max-w-md text-center text-sm text-foreground">
            <FileIcon className="mx-auto mb-2 size-8 opacity-30" />
            {panelError}
          </div>
        </div>
      </div>
    )
  }

  if (!activeTab) {
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="flex h-full items-center justify-center px-6">
          <div className="text-center text-sm text-foreground">
            <Files className="mx-auto mb-2 size-8 opacity-30" />
            {t('从左侧选择一个文件查看或编辑')}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto has-[.fizz-monaco]:overflow-visible">
      {/*
        文件面板**不显示** Monaco 自己那行工具栏（语言选择 / 格式化 / 复制）：刷新 /
         行号 / 换行 / 保存都在文件工具条上，下载留给列表菜单，两行叠着只会把
        编辑区压矮。格式化仍可用右键菜单里的「格式化文档」（Monaco 自带）。
      */}
      <FileContentView
        selectedOpener={activeTab.selectedOpener}
        fileName={fileName ?? activeTab.path.split('/').pop() ?? ''}
        path={activeTab.path}
        kind={activeTab.kind}
        viewMode={activeTab.viewMode}
        content={activeTab.content}
        mediaUrl={activeTab.mediaUrl}
        loading={activeTab.loading}
        mediaLoading={activeTab.mediaLoading}
        htmlSource={source}
        wordWrap={wordWrap}
        onWordWrapChange={onWordWrapChange}
        lineNumbers={lineNumbers}
        reveal={reveal}
        onInsertSnippet={onInsertSnippet}
        onChange={onChange}
        onZoom={onZoom}
        showMonacoHeader={false}
      />
    </div>
  )
}
