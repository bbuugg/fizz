/** Agent 外壳的模块上下文与注册入口。注册稳定声明，resolve 时才读取当下 app / 权限 / 回调。 */
import type { AgentApp } from '../hooks/useAgentApp'
import type { WorkspaceAddActions } from '../../features/chat/workspace-add-actions'
import type { HostConfig } from '@fizz/workspace/host-types'
import type { PluginPaletteProviderView, PaletteResultItem } from '@fizz/plugin/plugin-palette'
import { createPaletteRegistry, type PaletteModule } from './palette-modules'

export interface AgentPaletteContext {
  app: AgentApp
  t: (key: string, vars?: Record<string, string | number>) => string
  compact: boolean
  shortcuts: { action: string; accelerator: string }[]
  onOpenConversation: (id: string, workspaceId?: string) => void
  onNewConversation?: (workspaceId: string) => void
  onOpenHost: (host: HostConfig) => void
  workspaceAdd: Pick<WorkspaceAddActions, 'actions' | 'onAction' | 'addDirectory' | 'remoteHosts' | 'remoteDirSource' | 'addRemoteWorkspace'>
  pluginProviders: readonly PluginPaletteProviderView[]
  executePluginItem: (view: PluginPaletteProviderView, item: PaletteResultItem) => Promise<void>
}
export type AgentPaletteModule = PaletteModule<AgentPaletteContext>
export const agentPaletteRegistry = createPaletteRegistry<AgentPaletteContext>()
export const registerPaletteModule = agentPaletteRegistry.register
