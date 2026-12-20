"use client";

/**
 * 插件贡献的活动栏入口对应的侧边栏：把 `PluginClientSurface` 放进功能区侧栏外壳
 * （`ActivitySidebar`：宽度 / 手机抽屉 / 遮罩与其它功能区一致）。
 *
 * 插件在 `plugin.json` 的 `client.activity` 里声明入口，`client.surfaces` 里声明一个
 * `placement: 'sidebar'` 的面；这里按 `pluginId + surfaceId` 渲染那个面。
 */
import { ActivitySidebar } from '@fizz/agent-kit/shared/components/activity-sidebar'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

export function PluginActivitySidebar({
  app,
  pluginId,
  surfaceId,
  clientRev,
  width,
  mobileOpen,
  onMobileOpenChange
}: {
  app: AgentApp
  pluginId: string
  surfaceId: string
  clientRev?: string
  width: number
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
}) {
  return (
    <ActivitySidebar width={width} mobileOpen={mobileOpen} onMobileOpenChange={onMobileOpenChange}>
      <PluginClientSurface
        app={app}
        pluginId={pluginId}
        kind="view"
        id={surfaceId}
        {...(clientRev ? { clientRev } : {})}
        className="min-h-0 min-w-0 flex-1"
      />
    </ActivitySidebar>
  )
}
