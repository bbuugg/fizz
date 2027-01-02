/**
 * 设置 →「插件」：**全局（用户级）插件**的管理页。
 *
 * 插件只有全局作用域（内置 + `~/.fizz/plugins`），启停存服务端全局一份、与项目无关。
 *
 * 内容本体是 `shared/components/PluginsPanel`，这里在其下方放全局的插件 RPC 超时设置。
 */
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { WidgetSettings } from './WidgetSettings'
import { Timer } from 'lucide-react'
import { NumberField } from '@fizz/ui/number-field'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { DEFAULT_PLUGIN_RPC_TIMEOUT_SEC, MAX_PLUGIN_RPC_TIMEOUT_SEC } from '@fizz/workspace/prefs'
import { PluginSettingsPanels } from '@fizz/agent-kit/features/plugins/PluginSettingsPanels'
import { PluginsPanel } from '@fizz/agent-kit/shared/components/PluginsPanel'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useSettingsNavigation } from '@fizz/agent-kit/features/settings/navigation'

export function PluginsTab({
  app,
  subpage,
  params
}: {
  app: AgentApp
  subpage?: string
  params?: Record<string, string>
}) {
  const widgets = getAgentHostOrNull()?.capabilities.desktopWidgets
  const tr = useT()
  const nav = useSettingsNavigation()
  const pluginId = params?.pluginId ?? null
  const pluginSection = subpage === 'plugin-section' ? (params?.section ?? null) : null
  const inDetail = subpage === 'plugin' || subpage === 'plugin-section'
  return (
    <SettingsPage>
      <PluginsPanel
        app={app}
        inlineSettings
        settingsPanels={subpage === 'plugin' && pluginId && (
          <>
            <PluginSettingsPanels app={app} pluginId={pluginId} />
            {widgets && <WidgetSettings app={app} host={widgets} pluginId={pluginId} />}
          </>
        )}
        route={{ pluginId, section: pluginSection }}
        onOpenPlugin={(plugin) =>
          nav.openSubpage('plugin', { title: plugin.name, params: { pluginId: plugin.id } })
        }
        onOpenSection={(plugin, section) =>
          nav.openSubpage('plugin-section', {
            title: section,
            params: { pluginId: plugin.id, section }
          })
        }
        onBack={nav.back}
      />

      {!inDetail && (
      <SettingsGroup title={tr('插件超时')}>
        <SettingsRow
          icon={<Timer className="size-3.5" />}
          title={tr('插件 RPC 超时')}
          description={tr('单次插件调用超过该时长即中止，默认 {n} 秒', {
            n: DEFAULT_PLUGIN_RPC_TIMEOUT_SEC
          })}
          trailing={(
            <span className="flex shrink-0 items-center gap-1.5">
              <NumberField
                variant="muted"
                value={app.pluginRpcTimeoutSec}
                min={1}
                max={MAX_PLUGIN_RPC_TIMEOUT_SEC}
                onValueChange={(next) =>
                  app.setPluginRpcTimeoutSec(next ?? DEFAULT_PLUGIN_RPC_TIMEOUT_SEC)
                }
                invalidHint={tr('需为 {min}–{max} 的整数，离开输入框会夹到最近的边界', {
                  min: 1,
                  max: MAX_PLUGIN_RPC_TIMEOUT_SEC
                })}
                aria-label={tr('插件 RPC 超时')}
                className="w-24 font-mono"
              />
              <span className="text-xs text-muted-foreground">{tr('秒')}</span>
            </span>
          )}
        />
      </SettingsGroup>
      )}
    </SettingsPage>
  )
}
