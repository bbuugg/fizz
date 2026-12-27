/** Web / 桌面与手机版各有自己的设置导航，详情内的插件面统一在这里挂载。 */
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { PluginClientSurface } from './PluginClientSurface'

export function PluginSettingsPanels({ app, pluginId }: { app: AgentApp; pluginId: string }) {
  const surfaces = usePluginSurfaces(app)
  return surfaces
    .filter((surface) => surface.pluginId === pluginId && surface.placement === 'settings')
    .map((surface) => (
      <PluginClientSurface
        key={`${pluginId}:${surface.id}`}
        app={app}
        pluginId={pluginId}
        kind="view"
        id={surface.id}
        clientRev={surface.clientRev}
        className="h-auto min-w-0 overflow-visible"
      />
    ))
}
