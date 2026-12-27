import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { PluginClientSurface } from './PluginClientSurface'

/** 常驻，不随标签焦点或浮层开合重挂。禁用插件时卸载并释放插件自身资源。 */
export function PluginStatusBarItems({ app }: { app: AgentApp }) {
  return usePluginSurfaces(app)
    .filter((surface) => surface.placement === 'statusBar')
    .map((surface) => (
      <PluginClientSurface
        key={`${surface.pluginId}:${surface.id}`}
        app={app}
        pluginId={surface.pluginId}
        kind="view"
        id={surface.id}
        clientRev={surface.clientRev}
        inline
        className="flex h-full min-w-0 items-center overflow-hidden"
      />
    ))
}
