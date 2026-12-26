/** 关于与更新：应用自身的版本 / 软件更新入口（打包版专属）。 */
import { SettingsGroup, SettingsPage } from '@fizz/ui/settings-navigation'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { AppUpdateSection } from './AppUpdateSection'

export function AboutTab() {
  const tr = useT()
  return (
    <SettingsPage>
      <SettingsGroup title={tr('软件更新')}>
        <div className="px-3.5 py-3">
          <AppUpdateSection />
        </div>
      </SettingsGroup>
    </SettingsPage>
  )
}
