/** 插件级 WebSocket 端点常量与路径拼装。 */

/**
 * 插件级 WebSocket 端点前缀：`/api/plugins/ws/<pluginId>`。
 *
 * 插件服务端半用 `ctx.ws.handle(handler)` 注册处理器；鉴权走 `?token=`（与其它 WS 同款）。
 * desktop 经 IPC 桥建立，web / mobile 由 web-host 兜底拼地址。
 */
export const PLUGIN_WS_PATH = "/api/plugins/ws";

/** 拼某个插件的 WS 路径（不带 token；调用方按宿主能力补鉴权） */
export function pluginWsPath(pluginId: string): string {
  return `${PLUGIN_WS_PATH}/${encodeURIComponent(pluginId)}`;
}
