/**
 * 插件前端半的类型声明参考（复制进插件根即可获得编辑器提示）。
 *
 * 项目模式构建时会把 `react` 映射到宿主那一份，这里只声明插件入口与上下文形状；
 * 若要用 JSX 类型提示，在插件根 `npm install -D @types/react` 即可。
 */

export interface PluginRenderContext {
  pluginId: string
  surfaceId: string
  kind: 'view'
  /** 打开这一屏时带的参数（同一面 + 不同 params = 多屏） */
  params?: Record<string, string | number | boolean>
  /** 调服务端 `ctx.rpc.handle` 注册的方法（前端半唯一的后端入口） */
  rpc: (method: string, payload?: unknown) => Promise<unknown>
  /** 请求宿主开新标签（同面 + 同 params 只聚焦已有标签） */
  openView: (req: {
    surfaceId: string
    params?: Record<string, string | number | boolean>
    label?: string
    title?: string
  }) => void
  /** 打开既有会话标签 */
  openConversation?: (conversationId: string, workspaceId?: string) => void
  /** 弹出本插件的设置对话框 */
  openPluginSettings?: () => void
  /** sonner 提示 */
  notify: {
    success(message: string): void
    error(message: string): void
    info(message: string): void
    warning(message: string): void
  }
}

export interface PluginClientModule {
  render: (surfaceId: string, ctx: PluginRenderContext) => unknown
  dispose?: () => void
}

declare global {
  interface Window {
    __FIZZ_PLUGIN__?: (id: string, factory: (host: PluginClientHost) => PluginClientModule) => void
  }
}

export interface PluginClientHost {
  React: typeof import('react')
  ReactDOM: unknown
  h: typeof import('react').createElement
  ui: Record<string, unknown>
  Recharts?: Record<string, unknown>
  icons: Record<string, unknown>
  lib: { cn: (...parts: unknown[]) => string; h: string }
  SegmentedToggle?: unknown
  injectStyle: (css: string) => void
}
