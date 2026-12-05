/**
 * 文件内容区（预览 / 编辑）的**公共外壳**。
 *
 * 工作区文件面板（`FilesPanelFileBody`）和文件管理器的预览 / 编辑弹窗
 * （`FilePreviewDialog` / `FileEditorDialog`）现在共用这一份：
 *
 * - markdown → `FileMarkdownPreview`
 * - html → `FileHtmlPreview`（相对资源内联）
 * - 图片 / SVG / 视频 / 音频 → 媒体预览
 * - 其余文本 → `MonacoEditor`
 *
 * 以前文件管理器的预览弹窗自己写了 `<pre>` + `<textarea>`：markdown / html 只能看源码，
 * 编辑也没有语法高亮。把「按 kind 选渲染方式」这件事收到这里之后，两处不会再各长一套。
 *
 * ⚠️ 只负责**内容区**：弹窗标题 / 底部按钮 / 读取失败后的整块错误页留在调用方。
 */
import { Loader2 } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  hasDualView,
  isPreviewable,
  type PreviewKind
} from '@fizz/agent-kit/shared/lib/preview'
import { FileMarkdownPreview } from '@fizz/agent-kit/features/files/FileMarkdownPreview'
import { FileHtmlPreview, type HtmlPreviewSource } from '@fizz/agent-kit/features/files/FileHtmlPreview'
import MonacoEditor, { monacoLanguageOf } from '@fizz/agent-kit/features/files/MonacoEditor'

export interface FileContentViewProps {
  /** 文件名（推断 Monaco 语言用） */
  fileName: string
  /** 文件路径（HTML 预览解析相对资源用；与 `htmlSource` 配套） */
  path?: string
  kind: PreviewKind | null
  viewMode: 'preview' | 'edit'
  content: string
  mediaUrl?: string | null
  /** 正文读取中 */
  loading?: boolean
  /** 媒体 URL 读取中 */
  mediaLoading?: boolean
  /** markdown / html 预览时内联相对资源的数据源 */
  htmlSource?: HtmlPreviewSource
  wordWrap: 'on' | 'off'
  lineNumbers: boolean
  onChange?: (value: string) => void
  onZoom?: (src: string | null) => void
  /** 只读覆盖：缺省 `viewMode === 'preview'`。文件管理器「预览」是只读的 */
  readOnly?: boolean
  /** Monaco 顶部工具栏（语言 / 行号 / 换行 / 保存）；缺省编辑态显示、预览态收起 */
  showMonacoHeader?: boolean
  showLanguageSelector?: boolean
  showCopyButton?: boolean
  /** Monaco 下载按钮（编辑器弹窗里不需要，走弹窗底部的下载） */
  className?: string
}

export function FileContentView({
  fileName,
  path,
  kind,
  viewMode,
  content,
  mediaUrl = null,
  loading = false,
  mediaLoading = false,
  htmlSource,
  wordWrap,
  lineNumbers,
  onChange,
  onZoom,
  readOnly,
  showMonacoHeader,
  showLanguageSelector = false,
  showCopyButton = false,
  className
}: FileContentViewProps) {
  const t = useT()
  const preview = isPreviewable(kind) && (!hasDualView(kind) || viewMode === 'preview')

  if (kind === 'markdown' && viewMode === 'preview') {
    return (
      <div className={className ?? 'h-full overflow-auto'}>
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <FileMarkdownPreview markdown={content} />
        )}
      </div>
    )
  }

  if (kind === 'html' && viewMode === 'preview') {
    return (
      <div className={className ?? 'h-full overflow-auto'}>
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <FileHtmlPreview html={content} source={htmlSource} path={path} />
        )}
      </div>
    )
  }

  if (preview) {
    return (
      <div className={className ?? 'flex h-full items-center justify-center overflow-auto p-4'}>
        {mediaLoading ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        ) : kind === 'image' || kind === 'svg' ? (
          mediaUrl ? (
            <img
              src={mediaUrl}
              alt={fileName || 'preview'}
              onClick={() => onZoom?.(mediaUrl)}
              className="max-h-full max-w-full cursor-zoom-in object-contain"
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
          )
        ) : kind === 'video' ? (
          mediaUrl ? (
            <video src={mediaUrl} controls className="max-h-full max-w-full" style={{ maxWidth: '100%' }} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
          )
        ) : mediaUrl ? (
          <audio src={mediaUrl} controls className="w-96" />
        ) : (
          <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
        )}
      </div>
    )
  }

  return (
    <div className={className ?? 'h-full'}>
      <MonacoEditor
        value={loading ? '' : content}
        onChange={onChange}
        language={monacoLanguageOf(fileName)}
        readOnly={readOnly ?? viewMode === 'preview'}
        showLanguageSelector={showLanguageSelector}
        showCopyButton={showCopyButton}
        showHeader={showMonacoHeader ?? viewMode === 'edit'}
        wordWrap={wordWrap}
        lineNumbers={lineNumbers}
      />
    </div>
  )
}
