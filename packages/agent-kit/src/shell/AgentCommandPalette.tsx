/** 三端共用的装配点：注册稳定业务模块、注入最新上下文；业务实现留在各自 feature。 */
import { toast } from 'sonner'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { agentPaletteRegistry, registerPaletteModule, type AgentPaletteContext } from '@fizz/agent-kit/shared/lib/agent-palette'
import type { PaletteRegistry } from '@fizz/agent-kit/shared/lib/palette-modules'
import type { CommandPaletteEntry } from '@fizz/agent-kit/shared/lib/command-palette'
import { agentPaletteModule } from '@fizz/agent-kit/features/chat/agent-palette'
import { workspacePaletteModule } from '@fizz/agent-kit/features/chat/workspace-palette'
import { hostPaletteModule } from '@fizz/agent-kit/features/hosts/host-palette'
import { scriptPaletteModule } from '@fizz/agent-kit/features/scripts/script-palette'
import { pluginPaletteModule, usePluginPaletteContext } from '@fizz/agent-kit/features/plugins/plugin-palette'
import type { PaletteResultItem, PluginPaletteProviderView } from '@fizz/plugin/plugin-palette'
import { CommandPalette } from './CommandPalette'

// 只在装配时注册稳定声明；关掉任一行，该模块的命令 / 搜索 / 页面一起撤下。
const unregisterBuiltins = [
  registerPaletteModule(pluginPaletteModule),
  registerPaletteModule(workspacePaletteModule),
  registerPaletteModule(hostPaletteModule),
  registerPaletteModule(scriptPaletteModule),
  registerPaletteModule(agentPaletteModule),
]
// 开发热替换也走正常注销，避免保留旧声明或在下次求值时撞重复 ID。
import.meta.hot?.dispose(() => { for (const unregister of unregisterBuiltins) unregister() })

export interface AgentCommandPaletteProps extends Pick<AgentPaletteContext, 'app' | 'onOpenConversation' | 'onNewConversation' | 'onOpenHost' | 'workspaceAdd' | 'shortcuts'> {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialPage?: CommandPaletteEntry
  /** 宿主可提供独立注册表，避免不同工作台 / 测试之间互相覆盖。 */
  registry?: PaletteRegistry<AgentPaletteContext>
  /** 可选：由宿主接管插件命令的执行（桌面悬浮面板把动作转发给主窗口）。 */
  onExecutePluginItem?: (view: PluginPaletteProviderView, item: PaletteResultItem) => Promise<void>
}
export function AgentCommandPalette({ registry = agentPaletteRegistry, onExecutePluginItem, ...props }: AgentCommandPaletteProps) {
  const t = useT()
  const compact = useIsMobile()
  const plugins = usePluginPaletteContext({
    app: props.app,
    onOpenChange: props.onOpenChange,
    registry,
    ...(onExecutePluginItem ? { executePluginItem: onExecutePluginItem } : {})
  })
  return <CommandPalette registry={registry} context={{ ...props, t, compact, ...plugins }}
    open={props.open} onOpenChange={props.onOpenChange} initialPage={props.initialPage} compact={compact}
    onError={error => toast.error(error instanceof Error ? error.message : t('命令执行失败'))} />
}
