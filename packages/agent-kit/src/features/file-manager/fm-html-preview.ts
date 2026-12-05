/**
 * 文件管理器里的 HTML 预览：给 `FileHtmlPreview` 一个「文件所在目录」的数据源。
 *
 * `FileHtmlPreview` 的 `path` 用于解析相对引用，而它内部会把路径当成**工作区相对路径**
 * （`resolveAssetPath` 会去掉开头的 `/`）。文件管理器拿到的是绝对路径，所以这里传一个
 * 假的「同目录文件名」当 `path`，再由 `mediaUrl` 把解析出来的相对路径拼回绝对目录 ——
 * `<img src="assets/a.png">` 最终会去读 `<文件所在目录>/assets/a.png`。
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
  const cut = slash.lastIndexOf('/')
  const dir = cut >= 0 ? slash.slice(0, cut) : ''
  const join = (rel: string): string => (dir ? `${dir}/${rel}` : `/${rel}`)
  return {
    path: entry.name,
    source: { mediaUrl: (rel) => mediaUrl(join(rel)) }
  }
}
