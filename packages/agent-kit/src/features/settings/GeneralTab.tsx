/**
 * 通用设置：界面语言 + 屏幕常亮 + 网络代理 + 默认打开方式。
 *
 * 通知、存储路径、远程访问与安全、软件更新都已经各自独立成页（见
 * `NotificationsTab` / `StorageTab` / `RemoteAccessTab` / `AboutTab`），
 * 默认打开方式也从独立的设置项收进这一页；其余只留日常交互偏好，按手机系统设置的「分组列表」呈现。
 */
import { Languages, Sun } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { APP_LANGUAGES } from '@fizz/i18n'
import { useT } from '@fizz/agent-kit/shared/lib/language'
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
import { DefaultFileOpenersTab } from '@fizz/agent-kit/features/settings/DefaultFileOpenersTab'
import { DesktopLauncherSwitch } from '@fizz/agent-kit/features/settings/DesktopLauncherSettings'
import { useFileOpenerDefaults } from '@fizz/agent-kit/shared/lib/file-opener-prefs'
import { ProxySection } from '@fizz/agent-kit/features/settings/ProxySection'
import { GithubOAuthSection } from '@fizz/agent-kit/features/settings/GithubOAuthSection'
import { getAgentHost } from '@fizz/agent-client/host'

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
  const launcherHost = getAgentHost()
  const fileOpenerDefaults = useFileOpenerDefaults()

  return (
    <SettingsPage>
      <SettingsGroup title={tr('界面与系统')}>
        <SettingsChoicePopover
          title={tr('界面语言')}
          icon={<Languages className="size-3.5" />}
          description={tr('界面显示的语言')}
          valueLabel={APP_LANGUAGES.find((item) => item.value === app.language)?.label ?? '中文'}
          value={app.language}
          onSelect={(next) => void app.saveLanguage(next)}
          options={APP_LANGUAGES.map((item) => ({
            value: item.value,
            label: item.label
          }))}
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

      <SettingsGroup title={tr('网络代理')}>
        <ProxySection app={app} />
      </SettingsGroup>

      <GithubOAuthSection app={app} />

      {/* 桌面专属：悬浮命令面板（全局快捷键搜索窗）的开关；全局快捷键录制在「快捷键」设置 */}
      {typeof launcherHost.loadDesktopLauncher === 'function' &&
        typeof launcherHost.saveDesktopLauncher === 'function' && (
          <SettingsGroup title={tr('悬浮命令面板')}>
            <DesktopLauncherSwitch />
          </SettingsGroup>
        )}

      {Object.keys(fileOpenerDefaults).length > 0 && (
        <SettingsGroup
          title={tr('默认打开方式')}
          description={tr('仅显示手动设置过的文件类型。清除后按插件优先级打开；插件停用或卸载后自动移除相关默认项。')}
        >
          <div className="px-3.5 py-3">
            <DefaultFileOpenersTab />
          </div>
        </SettingsGroup>
      )}
    </SettingsPage>
  )
}
