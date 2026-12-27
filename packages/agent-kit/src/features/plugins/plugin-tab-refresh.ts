/**
 * 插件标签「刷新」：先重拉插件清单（让 `clientRev` / 启停状态与磁盘同步），
 * 再走 `requestReloadTab` 让标签内容卸载重挂（先过 `beforeReload` 守卫）。
 *
 * 为什么不直接 `reloadTabContent`：刷新是破坏性的（终端进程结束、草稿丢失、
 * 会议断开），必须经过标签登记的 `ctx.setCloseGuard` 确认，不能静默重挂。
 */
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { refreshPluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { invalidatePluginSettingsEntryMetaCache } from '@fizz/agent-kit/features/plugins/plugin-settings-opener'
import { requestReloadTab } from '@fizz/agent-kit/shell/layout/tab-reload'

/** 刷新一个插件标签：重拉插件清单 + 卸载重挂标签内容（守卫拦下时只刷新清单） */
export function refreshPluginTab(app: AgentApp | null, tabKey: string): void {
  refreshPluginSurfaces(app)
  invalidatePluginSettingsEntryMetaCache()
  void requestReloadTab(tabKey)
}
