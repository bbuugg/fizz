/**
 * 数据设置：主机 / 脚本 / 模型配置的导入与导出。
 *
 * 三端统一从「设置 → 数据」进入；web 左下角菜单与手机版原先的宿主扩展入口都已移除，
 * 设置页是唯一入口。弹窗本身仍是 `DataTransferDialog`（手机端会自动呈现为底部抽屉）。
 */
import { useState } from 'react'
import { FileDown, FileUp } from 'lucide-react'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { DataTransferDialog, type TransferMode } from '@fizz/agent-kit/features/transfer/DataTransferDialog'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { StorageSettingsGroup } from '@fizz/agent-kit/features/settings/StorageTab'

export function DataTab({ app }: { app: AgentApp }) {
  const tr = useT()
  const [mode, setMode] = useState<TransferMode>(null)
  return (
    <SettingsPage>
      <StorageSettingsGroup app={app} />
      <SettingsGroup
        title={tr('导入 / 导出')}
        footer={tr('主机只导出连接信息，不含密码和私钥；模型配置不含 API Key；导入后需要重新填写。')}
      >
        <SettingsRow
          icon={<FileUp className="size-4" />}
          title={tr('导出数据')}
          description={tr('把主机、脚本与模型配置打包导出成文件。')}
          onClick={() => setMode('export')}
        />
        <SettingsRow
          icon={<FileDown className="size-4" />}
          title={tr('导入数据')}
          description={tr('导入之前导出的数据包（zip 或 JSON）。')}
          onClick={() => setMode('import')}
        />
      </SettingsGroup>
      <DataTransferDialog app={app} mode={mode} onClose={() => setMode(null)} />
    </SettingsPage>
  )
}
