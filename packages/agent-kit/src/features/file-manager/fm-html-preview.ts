/**
 * 文件管理器里的 HTML 预览：给 `FileHtmlPreview` 一个「文件所在目录」的数据源。
 *
 * `FileHtmlPreview` 的 `path` 用于解析相对引用，而它内部会把路径当成**工作区相对路径**
 * （`resolveAssetPath` 会去掉开头的 `/`）。保留绝对路径的完整层级来解析 `../`，
 * 再把解析结果还原成绝对路径；不能先用假文件名解析，否则父目录信息会被根截断。
 *
 * 路径统一按 `/` 处理：Windows 的反斜杠会让 `FileHtmlPreview` 的 `dirOf` 认不出目录。
 */
import type { FmEntry } from '@fizz/contracts/agent-api'
import type { HtmlPreviewSource } from '@fizz/agent-kit/features/files/FileHtmlPreview'

export function htmlPreviewTargetFor(
  entry: FmEntry,
  mediaUrl: (path: string) => Promise<string>
): { path: string; source: HtmlPreviewSource } {
  const slash = entry.path.replace(/\\/g, '/')
  // 盘符与 UNC 共享根不参与 URL 的 `..` 归一化，避免退到另一盘或另一个共享。
  const root = /^[a-z]:/i.exec(slash)?.[0] ?? /^\/\/[^/]+\/[^/]+/.exec(slash)?.[0] ?? ''
  return {
    path: slash.slice(root.length),
    source: { mediaUrl: (rel) => mediaUrl(`${root}/${rel}`) }
  }
}
