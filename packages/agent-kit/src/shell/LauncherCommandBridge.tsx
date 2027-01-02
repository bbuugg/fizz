'use client'

/**
 * 桌面悬浮命令面板的**主窗口执行器**。
 *
 * 悬浮窗（`--fizz-launcher`）是独立渲染进程，只做展示与搜索；选中动作后经主进程把
 * `LauncherCommand` 转发到这里执行 —— 标签 / 弹窗 / 确认卡 / 插件 RPC 都归主窗口。
 * 正常 web / 手机端没有 IPC 驱动它，挂载后只是登记一个不会被调用的 handler。
 */
import { useEffect, useRef } from 'react'
import type { HostConfig } from '@fizz/workspace/host-types'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { WorkspaceAddActions } from '@fizz/agent-kit/features/chat/workspace-add-actions'
import { usePluginPaletteContext } from '@fizz/agent-kit/features/plugins/plugin-palette'
import { openPluginSettingsPage } from '@fizz/agent-kit/features/plugins/plugin-settings-opener'
import { agentPaletteRegistry } from '@fizz/agent-kit/shared/lib/agent-palette'
import { setLauncherCommandHandler } from '@fizz/agent-kit/shared/lib/launcher-command'
import { openRunScriptDialog } from '@fizz/agent-kit/shared/lib/script-run'

export function LauncherCommandBridge({
  app,
  openConversation,
  openHost,
  workspaceAdd
}: {
  app: AgentApp
  openConversation: (id: string, workspaceId?: string) => void
  openHost: (host: HostConfig) => void
  workspaceAdd: WorkspaceAddActions
}) {
  const palette = usePluginPaletteContext({
    app,
    registry: agentPaletteRegistry,
    onOpenChange: () => {}
  })
  const latest = useRef({ app, openConversation, openHost, workspaceAdd, execute: palette.executePluginItem })
  latest.current = { app, openConversation, openHost, workspaceAdd, execute: palette.executePluginItem }

  useEffect(() => {
    setLauncherCommandHandler((command) => {
      const current = latest.current
      switch (command.type) {
        case 'open-conversation':
          current.openConversation(command.conversationId, command.workspaceId)
          return
        case 'open-host':
          current.openHost(command.host)
          return
        case 'workspace-action':
          current.workspaceAdd.onAction(command.value)
          return
        case 'workspace-add-dir':
          current.workspaceAdd.addDirectory(command.path)
          return
        case 'workspace-add-remote':
          current.workspaceAdd.addRemoteWorkspace(command.hostId, command.path)
          return
        case 'run-script':
          openRunScriptDialog(command.scriptId)
          return
        case 'plugin-item':
          return current.execute(command.view, command.item)
        case 'open-plugin-settings':
          openPluginSettingsPage(command.pluginId, command.title)
          return
      }
    })
    return () => setLauncherCommandHandler(null)
  }, [])

  return null
}
