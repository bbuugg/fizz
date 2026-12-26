'use client'

/**
 * 插件在对话输入框上方贡献的槽位（`client.surfaces` 里 `placement: 'composer'` 的面）。
 *
 * 宿主只负责按当前会话渲染插件前端半，把 `conversationId` / `workspaceId` / 确认框递给
 * 插件上下文；具体显示什么、何时刷新、怎么控制全由插件自己通过 RPC 完成。
 */
import { useMemo } from 'react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'

export function PluginComposerSlots({ app }: { app: AgentApp }) {
  const surfaces = usePluginSurfaces(app)
  const conversationId = app.activeConversationId ?? undefined
  const workspaceId = app.activeWorkspaceId ?? undefined
  const slots = useMemo(
    () => surfaces.filter((surface) => surface.placement === 'composer'),
    [surfaces]
  )
  const params = useMemo<Record<string, string | number | boolean>>(
    () => ({
      ...(conversationId ? { conversationId } : {}),
      ...(workspaceId ? { workspaceId } : {})
    }),
    [conversationId, workspaceId]
  )
  if (!slots.length) return null
  return (
    <>
      {slots.map((surface) => (
        <PluginClientSurface
          key={`${surface.pluginId}:${surface.id}`}
          app={app}
          pluginId={surface.pluginId}
          kind="view"
          id={surface.id}
          clientRev={surface.clientRev}
          params={params}
          conversationId={conversationId}
          inline
        />
      ))}
    </>
  )
}
