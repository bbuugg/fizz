/**
 * 通用设置：界面语言 + 系统监控 + 屏幕常亮。
 *
 * 通知、存储路径、远程访问与安全、软件更新都已经各自独立成页（见
 * `NotificationsTab` / `StorageTab` / `RemoteAccessTab` / `AboutTab`），
 * 这里只留日常交互偏好，按手机系统设置的「分组列表」呈现。
 */
import { useState } from 'react'
import { Activity, Languages, Sun } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow, SettingsSwitchRow } from '@fizz/ui/settings-navigation'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  APP_LANGUAGES,
  DEFAULT_SYSTEM_MONITOR_SETTINGS,
  type SystemMonitorSettings
} from '@fizz/contracts'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { toast } from 'sonner'
import {
  retryWakeLock,
  saveWakeLockMode,
  useWakeLockDesired,
  useWakeLockMode,
  useWakeLockState,
  wakeLockSupported,
  type WakeLockMode
} from '@fizz/agent-kit/shared/lib/wake-lock'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'

const WAKE_LOCK_OPTIONS: ReadonlyArray<{ value: WakeLockMode; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'running', label: '会话进行中' },
  { value: 'always', label: '始终' }
]

export function GeneralTab({ app }: { app: AgentApp }) {
  const tr = useT()
  const wakeSupported = wakeLockSupported()
  const wakeMode = useWakeLockMode()
  const wakeDesired = useWakeLockDesired()
  const lockState = useWakeLockState()

  const systemMonitor = app.systemMonitorSettings ?? DEFAULT_SYSTEM_MONITOR_SETTINGS
  const [monitorSaving, setMonitorSaving] = useState(false)
  const saveMonitor = async (patch: Partial<SystemMonitorSettings>): Promise<void> => {
    setMonitorSaving(true)
    const ok = await app.saveSystemMonitorSettings(patch)
    setMonitorSaving(false)
    if (!ok) toast.error(tr('保存失败：{reason}', { reason: useAgentStore.getState().error ?? tr('未知原因') }))
  }

  return (
    <SettingsPage>
      <SettingsGroup title={tr('界面与系统')}>
        <SettingsChoicePopover
          title={tr('界面语言')}
          icon={<Languages className="size-3.5" />}
          description={tr('界面显示的语言')}
          valueLabel={app.language === 'en' ? 'English' : tr('中文')}
          value={app.language}
          onSelect={(next) => void app.saveLanguage(next)}
          options={APP_LANGUAGES.map((item) => ({
            value: item.value,
            label: item.label === 'English' ? 'English' : tr('中文')
          }))}
        />
        <SettingsSwitchRow
          id="system-monitor-enabled"
          icon={<Activity className="size-3.5" />}
          title={tr('系统监控')}
          description={tr('关闭后停止采样并隐藏监控')}
          checked={systemMonitor.enabled}
          disabled={monitorSaving}
          onCheckedChange={(next) => void saveMonitor({ enabled: next })}
        />
      </SettingsGroup>

      <SettingsGroup title={tr('交互')}>
        {wakeSupported ? (
          <>
            <SettingsChoicePopover
              title={tr('屏幕常亮')}
              icon={<Sun className="size-3.5" />}
              description={tr('避免屏幕自动熄屏')}
              valueLabel={tr(WAKE_LOCK_OPTIONS.find((option) => option.value === wakeMode)?.label ?? '关闭')}
              value={wakeMode}
              onSelect={saveWakeLockMode}
              options={WAKE_LOCK_OPTIONS.map((option) => ({
                value: option.value,
                label: tr(option.label)
              }))}
            />
            {wakeDesired && lockState === 'error' && (
              <SettingsRow
                icon={<Sun className="size-3.5" />}
                title={tr('常亮未生效')}
                description={tr('可重试或手动锁屏再解锁')}
                trailing={(
                  <Button size="sm" variant="outline" onClick={() => void retryWakeLock()}>
                    {tr('再试一次')}
                  </Button>
                )}
              />
            )}
          </>
        ) : (
          <SettingsRow
            icon={<Sun className="size-3.5" />}
            title={tr('屏幕常亮')}
            description={tr('浏览器不支持唤醒锁，可改用系统设置')}
          />
        )}
      </SettingsGroup>
    </SettingsPage>
  )
}
