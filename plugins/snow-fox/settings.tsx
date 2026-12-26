import { SettingsGroup, SettingsRow } from '@fizz/ui/settings-navigation'
import { Switch } from '@fizz/ui'
import type { Translate } from './messages'
import { setWorkbenchVisible, useWorkbenchVisible } from './visibility'

/** 插件设置页：只保留「工作台内显示」开关；桌面挂件继续由宿主的桌面挂件页管理。 */
export function WorkbenchSettings({ t }: { t: Translate }) {
  const visible = useWorkbenchVisible()
  return (
    <div className="min-w-0 space-y-4">
      <SettingsGroup title={t('显示位置')} footer={t('桌面小麦由「设置 → 插件 → 桌面挂件」单独控制，两边互不影响。')}>
        <SettingsRow
          title={t('工作台内显示')}
          description={t('关闭后只隐藏工作台内的小麦，不影响桌面挂件。')}
          trailing={<Switch checked={visible} onCheckedChange={(checked: boolean) => setWorkbenchVisible(checked)} />}
        />
      </SettingsGroup>
    </div>
  )
}
