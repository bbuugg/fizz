/**
 * 告诉 Monaco 的 AMD loader 去哪找 `vs` 资源：本地静态目录，不走 CDN。
 *
 * - web（http）下用绝对路径 `/monaco-editor/vs`；
 * - 桌面端是 `file://` 加载（`loadFile`），绝对路径会被解析成文件系统根
 *   （`file:///C:/monaco-editor/...`）→ `ERR_FILE_NOT_FOUND`，必须相对 index.html 解析
 *   （构建产物会由 `scripts/monaco-assets.mjs` 写到 renderer 产物旁边的 `monaco-editor/`）；
 * - 若以后 web 配了 basePath，`/monaco-editor/vs` 这里要跟着加前缀。
 *
 * 抽成独立模块是为了让「启动预热」（`useMonacoWarmup`）也能设：预热只 import
 * `loader`，不把整个编辑器组件拖进来。
 */
import { loader } from '@monaco-editor/react'

let configured = false

export function configureMonacoLoader(): void {
  if (configured) return
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  configured = true
  loader.config({
    paths: {
      vs:
        window.location.protocol === 'file:'
          ? new URL('monaco-editor/vs/', document.baseURI).href
          : '/monaco-editor/vs'
    }
  })
}
