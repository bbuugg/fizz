"use client";

import { useMemo, useRef, type ComponentType, type ReactNode } from 'react'
import { toast } from 'sonner'
import { ContainerTabGate } from '@fizz/agent-kit/features/projects/ContainerStartupView'
import { FileManagerPanel } from '@fizz/agent-kit/features/file-manager/FileManagerPanel'
import { LogsPanel } from '@fizz/agent-kit/features/logs/LogsPanel'
import { PluginTabContent } from '@fizz/agent-kit/features/plugins/PluginTabContent'
import { ScriptsPanel } from '@fizz/agent-kit/features/scripts/ScriptsPanel'
import { SettingsTabContent } from '@fizz/agent-kit/features/settings/SettingsTabContent'
import { SysmonPanel } from '@fizz/agent-kit/features/system-tasks/SysmonPanel'
import { TriggersPanel } from '@fizz/agent-kit/features/tasks/TriggersPanel'
import { TunnelPanel } from '@fizz/agent-kit/features/tunnels/TunnelPanel'
import {
  ConversationPanelLifecycle,
  type ConversationPanelPlatform
} from '@fizz/agent-kit/features/chat/ConversationPanelLifecycle'
import { useAppContext, type AppContextValue } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { conversationOfTab } from '@fizz/agent-kit/features/chat/conversation-tabs'
import {
  isConversationTabKey,
  isFilesTabKey,
  isLogsTabKey,
  isPluginTabKey,
  isScriptsTabKey,
  isSettingsTabKey,
  isSftpTabKey,
  isSysmonTabKey,
  isTriggersTabKey,
  isTunnelTabKey,
} from '@fizz/agent-kit/shared/lib/panel-tabs'
import { renameToolTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { requestReloadTab } from '@fizz/agent-kit/shell/layout/tab-reload'
import {
  PanelRegistryProvider,
  type PanelContribution,
  type PanelRegistryRuntime,
} from '@fizz/agent-kit/shell/layout/panel-view/registry'
import type { PanelContentProps } from '@fizz/agent-kit/shell/layout/panel-view/registry'
import { FeaturePanelTabMeta } from './tab-meta'
import {
  ConversationPanelContent,
  SftpPanelContent,
  TerminalPanelContent,
} from './contents'

export type PanelContributionPlatform = ConversationPanelPlatform

function withContainerGate(Content: ComponentType<PanelContentProps>): ComponentType<PanelContentProps> {
  function GatedContent(props: PanelContentProps) {
    return (
      <ContainerTabGate tabKey={props.tabKey}>
        <Content {...props} />
      </ContainerTabGate>
    )
  }
  GatedContent.displayName = `ContainerGate(${Content.displayName ?? Content.name ?? 'Panel'})`
  return GatedContent
}

const ConversationContent = withContainerGate(ConversationPanelContent)
const SftpContent = SftpPanelContent
const TerminalContent = TerminalPanelContent

function TunnelContent({ tabKey }: PanelContentProps) {
  return <TunnelPanel tabKey={tabKey} />
}

function LogsContent() {
  return <LogsPanel />
}

function FilesContent() {
  return <FileManagerPanel />
}

function SysmonContent() {
  return <SysmonPanel />
}

function TriggersContent() {
  return <TriggersPanel />
}

function ScriptsContent() {
  return <ScriptsPanel />
}

function SettingsContent() {
  return <SettingsTabContent />
}

function PluginContent({ tabKey }: PanelContentProps) {
  return <PluginTabContent tabKey={tabKey} />
}

const SimpleContent = {
   tunnel: TunnelContent,
   logs: LogsContent,
   files: FilesContent,
   sysmon: SysmonContent,
   triggers: TriggersContent,
   scripts: ScriptsContent,
   settings: SettingsContent,
   plugin: PluginContent,
}

function createContributions(
  contextRef: { current: AppContextValue },
  platform: PanelContributionPlatform,
): PanelContribution[] {
  const chat: PanelContribution = {
    id: 'conversation',
    matches: isConversationTabKey,
    Content: ConversationContent,
    TabMeta: FeaturePanelTabMeta,
    actions: {
      activate: (tabKey) => {
        const context = contextRef.current
        const conversationId = conversationOfTab(tabKey)
        if (conversationId === undefined) return
        if (conversationId === null) {
          if (context.app.activeConversationId !== null) {
            context.app.openConversation(null, { keepScroll: true })
          }
          return
        }
        if (conversationId === context.app.activeConversationId) return
        if (platform === 'mobile') context.openConversation(conversationId)
        else context.openConversation(conversationId, undefined, { keepScroll: true })
      },
      rename: (tabKey, title) => {
        const conversationId = conversationOfTab(tabKey)
        if (conversationId) void contextRef.current.app.renameConversation(conversationId, title)
      },
      reload: (tabKey) => {
        const conversationId = conversationOfTab(tabKey)
        if (!conversationId) {
          void requestReloadTab(tabKey)
          return
        }
        if (useAgentStore.getState().runningConversations[conversationId]) {
          toast('这一轮还在生成，先停止再刷新')
          return
        }
        void contextRef.current.app.reloadConversation(conversationId)
      },
    },
  }

  const definitions: PanelContribution[] = [
    chat,
    { id: 'sftp', matches: isSftpTabKey, Content: SftpContent, TabMeta: FeaturePanelTabMeta },
    { id: 'tunnel', matches: isTunnelTabKey, Content: SimpleContent.tunnel, TabMeta: FeaturePanelTabMeta },
    { id: 'files', matches: isFilesTabKey, Content: SimpleContent.files, TabMeta: FeaturePanelTabMeta },
    { id: 'sysmon', matches: isSysmonTabKey, Content: SimpleContent.sysmon, TabMeta: FeaturePanelTabMeta },
    { id: 'triggers', matches: isTriggersTabKey, Content: SimpleContent.triggers, TabMeta: FeaturePanelTabMeta },
    { id: 'scripts', matches: isScriptsTabKey, Content: SimpleContent.scripts, TabMeta: FeaturePanelTabMeta },
    { id: 'plugin', matches: isPluginTabKey, Content: SimpleContent.plugin, TabMeta: FeaturePanelTabMeta },
    // 手机壳当前没有应用日志与主区域设置标签入口，保持原有平台能力范围。
    ...(platform === 'desktop'
      ? [
          { id: 'logs', matches: isLogsTabKey, Content: SimpleContent.logs, TabMeta: FeaturePanelTabMeta },
          { id: 'settings', matches: isSettingsTabKey, Content: SimpleContent.settings, TabMeta: FeaturePanelTabMeta },
        ]
      : []),
    // 主机 / 本机终端是兜底类型；没有具体贡献匹配时按终端失效态提示处理。
    { id: 'terminal', matches: () => true, Content: TerminalContent, TabMeta: FeaturePanelTabMeta },
  ]
  return definitions
}

/**
 * 应用组合层：由功能集合组装面板注册表，再交给通用壳层。
 * mobile 与 desktop 可以选择不同贡献集，不需要在 PanelView 内判断平台或功能类型。
 */
export function FeaturePanelProvider({
  platform = 'desktop',
  children,
}: {
  platform?: PanelContributionPlatform
  children: ReactNode
}) {
  const context = useAppContext()
  const contextRef = useRef(context)
  contextRef.current = context

  const runtime = useMemo<PanelRegistryRuntime>(() => {
    const contributions = createContributions(contextRef, platform)
    const resolve = (tabKey: string) => contributions.find((item) => item.matches(tabKey))
    return {
      registry: { resolve },
      actions: {
        activate: (tabKey) => resolve(tabKey)?.actions?.activate?.(tabKey),
        rename: (tabKey, title) => {
          const contribution = resolve(tabKey)
          if (contribution?.actions?.rename) contribution.actions.rename(tabKey, title)
          else renameToolTab(tabKey, title)
        },
        reload: (tabKey) => {
          const contribution = resolve(tabKey)
          if (contribution?.actions?.reload) contribution.actions.reload(tabKey)
          else void requestReloadTab(tabKey)
        },
      },
    }
  }, [platform])

  return (
    <PanelRegistryProvider value={runtime}>
      <ConversationPanelLifecycle platform={platform} />
      {children}
    </PanelRegistryProvider>
  )
}
