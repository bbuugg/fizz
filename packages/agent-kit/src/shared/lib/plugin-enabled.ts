/**
 * 当前已启用插件 id 的轻量快照（随插件界面清单一起刷新；首次拉到之前不拦截）。
 * 独立成零依赖小模块：slash 命令等纯逻辑可直接同步判断，不必引入 surfaces 的插件前端加载器。
 */
let enabledIds: Set<string> | null = null

export function setEnabledPluginIds(ids: readonly string[] | undefined): void {
  if (Array.isArray(ids)) enabledIds = new Set(ids)
}

export function isPluginEnabledCached(pluginId: string): boolean {
  return enabledIds ? enabledIds.has(pluginId) : true
}
