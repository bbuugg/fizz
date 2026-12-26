/**
 * 非 React 代码（如 `open-file.ts` 的文件打开器、`PluginClientSurface` 的 `openView`）
 * 请求「在某个对话的右侧 SidePanel 开一颗插件标签」的桥。
 *
 * 为什么不用 React context：文件打开入口常是普通回调函数（不在组件树里），而
 * `openPluginSideTab` 真源在各 Provider 的 `patchPanelOf` 里。Provider 挂载时登记一次
 * 稳定处理器（内部用 ref 读最新 `sessionKey` 兜底），外部随时同步调用并拿到标签 key。
 */
import type { OpenPluginSideTabInput } from './panel-session'

export interface SidePanelOpenBridgeRequest extends OpenPluginSideTabInput {
  /** 目标对话标签 key；缺省 / null = 当前聚焦的对话标签（`sessionKey`） */
  panelKey?: string | null
}

type BridgeHandler = (req: SidePanelOpenBridgeRequest) => string | null

let current: BridgeHandler | null = null

export function registerPluginSidePanelBridge(handler: BridgeHandler): () => void {
  current = handler
  return () => {
    if (current === handler) current = null
  }
}

/** 开一颗插件 SidePanel 标签；桥未挂载或目标对话不存在时返回 null（调用方自行回落） */
export function openPluginSidePanelViaBridge(req: SidePanelOpenBridgeRequest): string | null {
  return current ? current(req) : null
}
