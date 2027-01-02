/**
 * Markdown 预览里的**相对图片引用**解析。
 *
 * `FileMarkdownPreview` 渲染的是工作区里的 `.md`（README / 文档），里面常见
 * `![alt](./images/a.png)`、`![](assets/b.png)` 这类相对路径。它们直接交给 `<img>`
 * 时是按**宿主页面**解析的：
 * - web：`http://<host>/images/a.png` → 404 / SPA 回退成 `index.html`；
 * - desktop：`file:///…/renderer/images/a.png` → 被 Electron 拦掉。
 *
 * 两端都不该把工作区里的图片暴露成可直链（`/api/workspaces/:id/media` 要鉴权），
 * 所以这里提供一份 `MarkdownImageSource`：`MarkdownImage` 把相对引用按 markdown 文件
 * 所在目录解析成工作区相对路径，再经 `FilesSource.mediaUrl`（带鉴权取字节 → blob: /
 * 同源地址）显示 —— 与 HTML 预览内联相对资源走同一条路。
 *
 * 外链（`http:` / `https:` / `data:` / `blob:` …）、协议相对（`//cdn…`）、服务端媒体
 * 路径（`/api/uploads/…` 等）一律不碰，交给 `MarkdownImage` 原来的处理。
 */
import { createContext } from 'react'
import { resolveAssetPath } from '@fizz/agent-kit/features/files/html-preview-assets'

export interface MarkdownImageSource {
  /** markdown 文件所在目录（工作区相对、`/` 分隔；根目录为空串） */
  baseDir: string
  /** 同 `FilesSource.mediaUrl`：取工作区文件的可显示 URL（web 同源 / desktop 走 IPC 成 blob:） */
  mediaUrl(path: string): Promise<string>
}

export const MarkdownImageSourceContext = createContext<MarkdownImageSource | null>(null)

/** 服务端媒体路径（公开上传 / 截图 / 聊天图片 / 工作区媒体）不按工作区文件解析 */
const SERVER_MEDIA_PATH_RE =
  /^\/?api\/(?:uploads|screenshots|chat-images)\/|^\/?api\/workspaces\/[^/]+\/media(?:\?|$)/

export function isServerMediaPath(src: string): boolean {
  return SERVER_MEDIA_PATH_RE.test(src.trim())
}

/** markdown 文件路径 → 所在目录（统一按 `/` 处理，Windows 反斜杠不能让目录解析失效） */
export function markdownBaseDirOf(path: string): string {
  const slash = path.replace(/\\/g, '/')
  const at = slash.lastIndexOf('/')
  return at < 0 ? '' : slash.slice(0, at)
}

/**
 * 把 markdown 里的图片 `src` 解析成工作区相对路径。
 *
 * 返回 `null` = 不是工作区里的相对资源（外链 / data / blob / 锚点 / 服务端媒体路径），
 * 调用方保持原样显示。
 */
export function resolveMarkdownImagePath(baseDir: string, src: string): string | null {
  const value = src.trim()
  if (!value || isServerMediaPath(value)) return null
  return resolveAssetPath(baseDir, value)
}

/**
 * 中间协议：把解析后的工作区相对路径编码成 `fizz-workspace:<encodeURIComponent(path)>`。
 *
 * 为什么不直接留给 `MarkdownImage` 按 `baseDir` 现算：Streamdown 默认的 `harden`
 * （`defaultOrigin: undefined`、`allowedImagePrefixes: ["*"]`）在渲染前就会改写 / 拦截
 * `<img src>`：
 * - 裸相对路径（`images/a.png`）解析失败 → 整个 `<img>` 被替换成 `[Image blocked: …]`；
 * - `./a.png` / `../a.png` 被归一成根相对路径（`/a.png`），丢掉 markdown 所在目录。
 * 自定义协议不在 `harden` 的拦截表里（`allowedProtocols: ["*"]` 且不是危险协议），会
 * 原样透传到 `MarkdownImage`，由它解码后经 `mediaUrl` 带鉴权取字节。
 */
const WORKSPACE_IMAGE_PREFIX = 'fizz-workspace:'

export function workspaceImageSrc(path: string): string {
  return `${WORKSPACE_IMAGE_PREFIX}${encodeURIComponent(path)}`
}

export function parseWorkspaceImageSrc(src: string): string | null {
  const value = src.trim()
  if (!value.startsWith(WORKSPACE_IMAGE_PREFIX)) return null
  const encoded = value.slice(WORKSPACE_IMAGE_PREFIX.length)
  if (!encoded) return null
  try {
    return decodeURIComponent(encoded) || null
  } catch {
    return null
  }
}

type HastNode = {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/**
 * rehype 插件：必须在默认 `harden` **之前**执行（见 `workspaceImageSrc` 的说明），
 * 把 markdown 里的相对图片引用改写成工作区路径的中间协议；外链 / data / blob / 服务端
 * 媒体路径原样保留，交给 `harden` 与 `MarkdownImage` 原来的处理。
 */
export function rehypeWorkspaceImages(baseDir: string) {
  return () => (tree: HastNode): void => {
    const visit = (node: HastNode): void => {
      if (node.type === 'element' && node.tagName === 'img') {
        const src = node.properties?.src
        if (typeof src === 'string') {
          const resolved = resolveMarkdownImagePath(baseDir, src)
          if (resolved) node.properties = { ...node.properties, src: workspaceImageSrc(resolved) }
        }
      }
      if (node.children) for (const child of node.children) visit(child)
    }
    visit(tree)
  }
}
