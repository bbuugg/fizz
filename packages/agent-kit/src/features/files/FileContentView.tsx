/**
 * 文件内容区（预览 / 编辑）的**公共外壳**。
 *
 * 工作区文件面板（`FilesPanelFileBody`）和文件管理器的预览 / 编辑弹窗
 * （`FilePreviewDialog` / `FileEditorDialog`）现在共用这一份：
 *
 * - markdown → `FileMarkdownPreview`
 * - html → `FileHtmlPreview`（相对资源内联）
 * - 图片 / SVG / 音频 → 媒体预览；视频 → 视频播放器插件
 * - 其余文本 → `MonacoEditor`（手机 / 平板只读预览走 `ReadOnlyFileText`，可原生选字复制）
 *
 * 以前文件管理器的预览弹窗自己写了 `<pre>` + `<textarea>`：markdown / html 只能看源码，
 * 编辑也没有语法高亮。把「按 kind 选渲染方式」这件事收到这里之后，两处不会再各长一套。
 *
 * ⚠️ 只负责**内容区**：弹窗标题 / 底部按钮 / 读取失败后的整块错误页留在调用方。
 */
import { useEffect, useState } from 'react'
import type { PluginFileOpenerView } from '@fizz/plugin'
import { PluginFilePreview } from '@fizz/agent-kit/features/files/PluginFilePreview'
import { findFilePreview, useFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import { Loader2 } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  createSvgPreview,
  hasDualView,
  isPreviewable,
  type PreviewKind
} from '@fizz/agent-kit/shared/lib/preview'
import { FileMarkdownPreview } from '@fizz/agent-kit/features/files/FileMarkdownPreview'
import { FileHtmlPreview, type HtmlPreviewSource } from '@fizz/agent-kit/features/files/FileHtmlPreview'
import MonacoEditor, { monacoLanguageOf } from '@fizz/agent-kit/features/files/MonacoEditor'
import { ReadOnlyFileText } from '@fizz/agent-kit/features/files/ReadOnlyFileText'
import type { FileRevealTarget } from '@fizz/agent-kit/features/files/file-reveal-channel'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'

export interface FileContentViewProps {
  selectedOpener?: PluginFileOpenerView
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
  /**
   * 自动换行是**受控**的：`wordWrap` 由调用方（`editor-view-prefs`）持有。
   * 编辑器里的 Alt+Z 想改它就只能从这里回调出去 —— 不传的话 Monaco 内部切了也会被
   * 下一次渲染的受控值盖回去（表现就是「Alt+Z 没反应」）。
   */
  onWordWrapChange?: (wordWrap: 'on' | 'off') => void
  lineNumbers: boolean
  /** 打开后定位到某一行（正文搜索结果用；其它入口不传） */
  reveal?: FileRevealTarget
  /** 右键「添加文本 / 选区到会话」；只有会话里的文件标签会传（文件管理器弹窗没有会话） */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  onChange?: (value: string) => void
  onZoom?: (src: string | null) => void
  /** 只读覆盖：缺省 `viewMode === 'preview'`。文件管理器「预览」是只读的 */
  readOnly?: boolean
  /** Monaco 顶部工具栏（语言 / 行号 / 换行 / 保存）；缺省编辑态显示、预览态收起 */
  showMonacoHeader?: boolean
  monacoHeaderHost?: HTMLElement | null
  showLanguageSelector?: boolean
  showCopyButton?: boolean
  /** Monaco 下载按钮（编辑器弹窗里不需要，走弹窗底部的下载） */
  className?: string
}

export function FileContentView({
  selectedOpener,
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
  onWordWrapChange,
  lineNumbers,
  reveal,
  onInsertSnippet,
  onChange,
  onZoom,
  readOnly,
  showMonacoHeader,
  monacoHeaderHost,
  showLanguageSelector = false,
  showCopyButton = false,
  className
}: FileContentViewProps) {
  const t = useT()
  const opener = findFilePreview(fileName, useFileOpeners(), selectedOpener)
  const preview = isPreviewable(kind) && (!hasDualView(kind) || viewMode === 'preview')

  /**
   * SVG 是文本（可编辑），预览形态直接用当前 `content` 造 object URL（与文件管理器编辑器
   * 弹窗同一做法）。以前这里等 `mediaUrl`，但 `isMediaKind('svg')` 为 false —— 文件面板
   * 从不给 svg 取 mediaUrl，于是工作区里打开 svg 永远显示「预览加载失败」。
   */
  const svgPreview = kind === 'svg' && viewMode === 'preview' && !loading
  const [svgUrl, setSvgUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!svgPreview) {
      setSvgUrl(null)
      return
    }
    const created = createSvgPreview(content)
    setSvgUrl(created.url)
    return created.dispose
  }, [svgPreview, content])

  if (opener) {
    return <div className={className ?? 'h-full min-h-0'}>
      {mediaLoading || !mediaUrl ? (
        <div className="flex h-full items-center justify-center">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : <PluginFilePreview opener={opener} path={path ?? fileName} fileUrl={mediaUrl} />}
    </div>
  }

  // 视频播放只由插件提供。缺少插件时不等待 mediaUrl，也不偷偷回落到另一份原生播放器。
  if (kind === 'video') {
    return <div className={className ?? 'flex h-full items-center justify-center p-4'}>
      <p className="text-sm text-muted-foreground">{t('视频预览需要安装并启用视频播放器插件')}</p>
    </div>
  }

  if (kind === 'markdown' && viewMode === 'preview') {
    return (
      <div className={className ?? 'h-full overflow-auto'}>
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <FileMarkdownPreview
            markdown={content}
            path={path}
            source={htmlSource}
            onInsertSnippet={onInsertSnippet}
          />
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
        {mediaLoading || (kind === 'svg' && loading) ? (
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        ) : kind === 'svg' ? (
          svgUrl ? (
            <img
              src={svgUrl}
              alt={fileName || 'preview'}
              onClick={() => onZoom?.(svgUrl)}
              className="max-h-full max-w-full cursor-zoom-in object-contain"
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
          )
        ) : kind === 'image' ? (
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
        ) : mediaUrl ? (
          <audio src={mediaUrl} controls className="w-96" />
        ) : (
          <p className="text-sm text-muted-foreground">{t('预览加载失败')}</p>
        )}
      </div>
    )
  }

  const readOnlyView = readOnly ?? viewMode === 'preview'
  /**
   * 普通文本的预览形态固定使用只读代码组件：它按文件类型做 Shiki 高亮，且 DOM 文本可原生选择。
   * 与 Markdown / HTML 一样，预览和编辑由上层 viewMode 切换；编辑态仍使用 Monaco。
   */
  if (readOnlyView && kind === null) {
    return (
      <div className={className ?? 'h-full'}>
        <ReadOnlyFileText
          value={loading ? '' : content}
          fileName={fileName}
          path={path}
          wordWrap={wordWrap}
          lineNumbers={lineNumbers}
          reveal={reveal}
          onInsertSnippet={onInsertSnippet}
        />
      </div>
    )
  }

  return (
    <div className={className ?? 'h-full'}>
      <MonacoEditor
        value={loading ? '' : content}
        onChange={onChange}
        language={monacoLanguageOf(fileName)}
        readOnly={readOnlyView}
        showLanguageSelector={showLanguageSelector}
        showCopyButton={showCopyButton}
        showHeader={showMonacoHeader ?? viewMode === 'edit'}
        headerHost={monacoHeaderHost}
        wordWrap={wordWrap}
        onWordWrapChange={onWordWrapChange}
        lineNumbers={lineNumbers}
        reveal={reveal}
        path={path}
        onInsertSnippet={onInsertSnippet}
      />
    </div>
  )
}
