/**
 * 设置项的**内容区**：给一个 tab id，渲染对应表单。
 *
 * 导航形态（桌面两栏 / 手机两级）不进这里 —— 两个壳只负责「选中了哪一项、滚动容器
 * 多大」，内容由这一份统一渲染，免得两边的表单各漂一份。
 * 新增设置项 = `sections.ts` 登记一行 + 这里加一个分支。
 */
import type { SettingsCommonProps, SettingsExtraGroup, SettingsRouteProps } from '@fizz/agent-kit/features/settings/types'
import { AcpTab } from '@fizz/agent-kit/features/settings/AcpTab'
import { CliAgentsTab } from '@fizz/agent-kit/features/settings/CliAgentsTab'
import { AboutTab } from '@fizz/agent-kit/features/settings/AboutTab'
import { AiPreferencesTab } from '@fizz/agent-kit/features/settings/AiPreferencesTab'
import { AppearanceTab } from '@fizz/agent-kit/features/settings/AppearanceTab'
import { ContainerTab } from '@fizz/agent-kit/features/settings/ContainerTab'
import { DataTab } from '@fizz/agent-kit/features/settings/DataTab'
import { DefaultFileOpenersTab } from '@fizz/agent-kit/features/settings/DefaultFileOpenersTab'
import { GeneralTab } from '@fizz/agent-kit/features/settings/GeneralTab'
import { HistoryTab } from '@fizz/agent-kit/features/settings/HistoryTab'
import { McpTab } from '@fizz/agent-kit/features/settings/McpTab'
import { ModelsTab } from '@fizz/agent-kit/features/settings/ModelsTab'
import { NotificationsTab } from '@fizz/agent-kit/features/settings/NotificationsTab'
import { PluginsTab } from '@fizz/agent-kit/features/settings/PluginsTab'
import { RemoteAccessTab } from '@fizz/agent-kit/features/settings/RemoteAccessTab'
import { ShortcutsTab } from '@fizz/agent-kit/features/settings/ShortcutsTab'
import { SkillsTab } from '@fizz/agent-kit/features/settings/SkillsTab'
import { SubagentsTab } from '@fizz/agent-kit/features/settings/SubagentsTab'
import { TerminalTab } from '@fizz/agent-kit/features/settings/TerminalTab'
import { UsageTab } from '@fizz/agent-kit/features/settings/UsageTab'
import { VoiceTab } from '@fizz/agent-kit/features/settings/VoiceTab'

export function SettingsContent({
  tab,
  extraGroups,
  app,
  shortcuts,
  onSaveShortcuts,
  onShortcutRecordingChange,
  subpage,
  params
}: SettingsCommonProps &
  SettingsRouteProps & {
    /** 当前选中项；扩展分组的 id 也在这里出现，所以是 string */
    tab: string
    /** 只有手机壳会传（内置项之外的那几项）；动作项没有 content，自然是 undefined */
    extraGroups?: SettingsExtraGroup[]
  }) {
  /** 宿主扩展项的内容（手机版的「数据」）；动作项（「退出」）没有内容页 */
  const extraContent = extraGroups
    ?.flatMap((group) => group.items)
    .find((item) => item.id === tab)?.content

  return (
    <>
      {tab === 'default-file-openers' && <DefaultFileOpenersTab />}
      {tab === 'general' && <GeneralTab app={app} />}
      {tab === 'notifications' && <NotificationsTab />}
      {tab === 'history' && <HistoryTab app={app} />}
      {tab === 'appearance' && <AppearanceTab />}
      {tab === 'terminal' && <TerminalTab app={app} />}
      {tab === 'voice' && <VoiceTab app={app} subpage={subpage} />}
      {tab === 'container' && <ContainerTab app={app} subpage={subpage} />}
      {tab === 'remote-access' && <RemoteAccessTab app={app} />}
      {tab === 'data' && <DataTab app={app} />}
      {tab === 'about' && <AboutTab />}
      {tab === 'ai-prefs' && <AiPreferencesTab app={app} subpage={subpage} />}
      {tab === 'subagents' && <SubagentsTab app={app} subpage={subpage} />}
      {tab === 'models' && <ModelsTab app={app} subpage={subpage} params={params} />}
      {tab === 'acp' && <AcpTab app={app} subpage={subpage} />}
      {tab === 'cli-agents' && <CliAgentsTab app={app} />}
      {tab === 'skills' && <SkillsTab app={app} subpage={subpage} params={params} />}
      {tab === 'plugins' && <PluginsTab app={app} subpage={subpage} params={params} />}
      {tab === 'mcp' && <McpTab app={app} subpage={subpage} params={params} />}
      {tab === 'usage' && <UsageTab app={app} />}
      {tab === 'shortcuts' && (
        <ShortcutsTab
          shortcuts={shortcuts}
          onSave={onSaveShortcuts}
          onRecordingChange={onShortcutRecordingChange}
        />
      )}
      {extraContent}
    </>
  )
}
