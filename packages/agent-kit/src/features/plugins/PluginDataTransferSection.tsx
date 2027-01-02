/**
 * 插件详情页的「数据导入导出」分组：声明来自 `plugin.json` 的 `dataTransfer`，
 * 宿主统一渲染入口与弹窗；插件只通过 `ctx.dataTransfer.provide(...)` 交出数据。
 */
import { useState } from 'react'
import type { PluginDataTransferDeclaration } from '@fizz/plugin/plugin-data'
import { SettingsActionRow, SettingsGroup } from '@fizz/ui/settings-navigation'
import type { AgentApi } from '@fizz/agent-client/api'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import {
  localizePluginDataTransfer,
  type PluginMessages
} from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { PluginDataTransferDialog, type PluginDataTransferMode } from './PluginDataTransferDialog'

export function PluginDataTransferSection({
  api,
  pluginId,
  pluginEnabled,
  declarations,
  i18n
}: {
  api: AgentApi
  pluginId: string
  pluginEnabled: boolean
  declarations: PluginDataTransferDeclaration[]
  i18n?: PluginMessages
}) {
  const t = useT()
  const language = useLanguage()
  const [mode, setMode] = useState<PluginDataTransferMode>(null)
  const localized = localizePluginDataTransfer(declarations, i18n, language)
  const exportable = localized.filter((item) => item.direction !== 'import')
  const importable = localized.filter((item) => item.direction !== 'export')

  return (
    <>
      <SettingsGroup
        title={t('数据导入导出')}
        footer={t('仅包含插件声明的数据，不自动导出设置值与密钥；插件停用时请先启用。')}
      >
        <SettingsActionRow
          title={t('导出数据…')}
          description={t('选择可导出的数据集，下载为本插件的 JSON 数据文件。')}
          disabled={!pluginEnabled || exportable.length === 0}
          onClick={() => setMode('export')}
        />
        <SettingsActionRow
          title={t('导入数据…')}
          description={t('选择本插件导出的数据文件，预览后导入所选数据集。')}
          disabled={!pluginEnabled || importable.length === 0}
          onClick={() => setMode('import')}
        />
      </SettingsGroup>
      <PluginDataTransferDialog
        api={api}
        mode={mode}
        pluginId={pluginId}
        declarations={localized}
        onClose={() => setMode(null)}
      />
    </>
  )
}
