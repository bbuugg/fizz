'use client'

/**
 * `ctx.pluginSettings.Field` 的实现：让自定义设置面按字段 id 直接复用宿主原生设置行。
 *
 * 为什么放 Context 而不是把 `Field` 每次 useMemo 现包一层：
 * 组件函数引用一旦随渲染变化，React 会卸载旧树重挂新树，输入框每敲一个字就丢一次焦点。
 * 这里 `SettingsBridgeField` 是模块级稳定引用，设置值 / 多语言 / 保存回调通过 Context 下发。
 *
 * 联动与取值口径：
 * - 渲染复用 `PluginSettingsForm`（单行 filter），控件交互（即时 / 失焦保存、secret 留空不改、
 *   min/max 校验、失败回滚草稿并 toast）与宿主设置页完全一致；
 * - `dependsOn` 按完整 `settings`（含被部分接管、未画进自动表单的字段）解析，字段不可见时不渲染；
 * - 保存成功后立即本地刷新，并广播 `notifyPluginSettingsSaved`（带自身 token 排除自己），
 *   让同一插件的其它自定义设置面同步拿到新值；宿主 `PluginsPanel` 保存其它字段时也会通知到这里。
 */
import * as React from 'react'
import type { PluginSettingValue, PluginSettingView } from '@fizz/plugin'
import { useLanguage } from '@fizz/agent-kit/shared/lib/language'
import { localizePluginSettings } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  PluginSettingsForm,
  isPluginSettingVisible
} from '@fizz/agent-kit/shared/components/PluginsPanel'
import {
  notifyPluginSettingsSaved,
  subscribePluginSettingsSaved
} from '@fizz/agent-kit/shared/lib/plugin-settings-replace'

interface PluginSettingsFieldContextValue {
  pluginId: string
  settings: PluginSettingView[]
  api: AgentApp['api']
  onSave: (patch: Record<string, PluginSettingValue | null>) => Promise<void>
}

const PluginSettingsFieldContext = React.createContext<PluginSettingsFieldContextValue | null>(null)

export function PluginSettingsFieldProvider({
  app,
  pluginId,
  manifestI18n,
  enabled,
  children
}: {
  app: AgentApp
  pluginId: string
  manifestI18n?: Record<string, Record<string, string>>
  /** 只有 placement: 'settings' 的面才启用；用 prop 开关而不是条件包裹，避免清单晚到时重挂插件树 */
  enabled: boolean
  children: React.ReactNode
}) {
  const language = useLanguage()
  const [rawSettings, setRawSettings] = React.useState<PluginSettingView[]>([])
  const apiRef = React.useRef(app.api)
  apiRef.current = app.api
  const genRef = React.useRef(0)
  const tokenRef = React.useRef<object>({})

  const refresh = React.useCallback(async () => {
    const current = apiRef.current
    if (!current) return
    const gen = ++genRef.current
    const data = await current.listGlobalPlugins()
    if (gen === genRef.current) setRawSettings(data.ui[pluginId]?.settings ?? [])
  }, [pluginId])

  React.useEffect(() => {
    if (!enabled) return
    void refresh().catch(() => {})
    return subscribePluginSettingsSaved(
      pluginId,
      () => {
        void refresh().catch(() => {})
      },
      tokenRef.current
    )
  }, [enabled, pluginId, refresh])

  const onSave = React.useCallback(
    async (patch: Record<string, PluginSettingValue | null>): Promise<void> => {
      const current = apiRef.current
      if (!current) throw new Error('未连接服务端')
      await current.savePluginConfig(pluginId, patch)
      await refresh()
      notifyPluginSettingsSaved(pluginId, tokenRef.current)
    },
    [pluginId, refresh]
  )

  const settings = React.useMemo(
    () => localizePluginSettings(rawSettings, manifestI18n, language),
    [rawSettings, manifestI18n, language]
  )

  const value = React.useMemo<PluginSettingsFieldContextValue>(
    () => ({ pluginId, settings, api: apiRef.current, onSave }),
    [pluginId, settings, onSave]
  )

  return (
    <PluginSettingsFieldContext.Provider value={enabled ? value : null}>
      {children}
    </PluginSettingsFieldContext.Provider>
  )
}

/** 模块级稳定组件引用：供 `ctx.pluginSettings.Field` 直接作为 JSX 组件使用 */
export function SettingsBridgeField({ id }: { id: string }) {
  const bridge = React.useContext(PluginSettingsFieldContext)
  if (!bridge) return null
  const item = bridge.settings.find((entry) => entry.id === id)
  if (!item || !isPluginSettingVisible(item, bridge.settings)) return null
  return (
    <PluginSettingsForm
      settings={bridge.settings}
      filter={(entry) => entry.id === id}
      onSave={bridge.onSave}
      pluginId={bridge.pluginId}
      api={bridge.api}
    />
  )
}
