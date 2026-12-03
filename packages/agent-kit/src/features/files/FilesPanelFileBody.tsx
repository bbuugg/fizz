import type { ReactNode } from 'react'
import { FileMarkdownPreview } from '@fizz/agent-kit/features/files/FileMarkdownPreview'
import { FileHtmlPreview, type HtmlPreviewSource } from '@fizz/agent-kit/features/files/FileHtmlPreview'
import MonacoEditor, { monacoLanguageOf } from '@fizz/agent-kit/features/files/MonacoEditor'
import type { DiffTab, OpenTab } from '@fizz/agent-kit/features/files/files-panel-types'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { File as FileIcon, Files, Loader2 } from 'lucide-react'
import { FileDiffView } from '@fizz/agent-kit/features/git/FileDiffView'

/** 文件面板右侧的文件内容：错误、预览、媒体和 Monaco 编辑器。 */
export function FilesPanelFileBody({
  activeTab,
  diffTab,
  diffHeaderStart,
  panelError,
  fileName,
  showPreview,
  source,
  wordWrap,
  lineNumbers,
  onChange,
  onZoom
}: {
  activeTab: OpenTab | null
  diffTab: DiffTab | null
  diffHeaderStart?: ReactNode
  panelError: string | null
  fileName: string | null
  showPreview: boolean
  source?: HtmlPreviewSource
  wordWrap: 'on' | 'off'
  lineNumbers: boolean
  onChange: (value: string) => void
  onZoom: (src: string | null) => void
}) {
  const t = useT()
  const diffPath = diffTab
    ? diffTab.commit
      ? t('{path}（提交 {short}）', { path: diffTab.commit.label, short: diffTab.commit.short })
      : diffTab.staged
        ? t('{path}（已暂存）', { path: diffTab.path })
        : diffTab.path
    : ''

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {diffTab ? (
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
              />
            </div>
          )}
        </div>
      ) : panelError ? (
        <div className="flex h-full items-center justify-center px-6">
          <div className="max-w-md text-center text-sm text-foreground">
            <FileIcon className="mx-auto mb-2 size-8 opacity-30" />
            {panelError}
          </div>
        </div>
      ) : activeTab && activeTab.kind === 'markdown' && activeTab.viewMode === 'preview' ? (
        activeTab.loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="h-full overflow-auto">
            <FileMarkdownPreview markdown={activeTab.content} />
          </div>
        )
      ) : activeTab && activeTab.kind === 'html' && activeTab.viewMode === 'preview' ? (
        activeTab.loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <FileHtmlPreview html={activeTab.content} source={source} path={activeTab.path} />
        )
      ) : activeTab && showPreview ? (
        <div className="flex h-full items-center justify-center overflow-auto p-4">
          {activeTab.mediaLoading ? (
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          ) : activeTab.kind === 'image' || activeTab.kind === 'svg' ? (
            activeTab.mediaUrl ? (
              <img
                src={activeTab.mediaUrl}
                alt={fileName ?? 'preview'}
                onClick={() => onZoom(activeTab.mediaUrl)}
                className="max-h-full max-w-full cursor-zoom-in object-contain"
              />
            ) : (
              <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
            )
          ) : activeTab.kind === 'video' ? (
            activeTab.mediaUrl ? (
              <video src={activeTab.mediaUrl} controls className="max-h-full max-w-full" style={{ maxWidth: '100%' }} />
            ) : (
              <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
            )
          ) : activeTab.mediaUrl ? (
            <audio src={activeTab.mediaUrl} controls className="w-96" />
          ) : (
            <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
          )}
        </div>
      ) : activeTab ? (
        <MonacoEditor
          value={activeTab.loading ? '' : activeTab.content}
          onChange={onChange}
          language={monacoLanguageOf(fileName)}
          showLanguageSelector
          showCopyButton
          showHeader={activeTab.viewMode === 'edit'}
          wordWrap={wordWrap}
          lineNumbers={lineNumbers}
        />
      ) : (
        <div className="flex h-full items-center justify-center px-6">
          <div className="text-center text-sm text-foreground">
            <Files className="mx-auto mb-2 size-8 opacity-30" />
            {t('从左侧选择一个文件查看或编辑')}
          </div>
        </div>
      )}
    </div>
  )
}
