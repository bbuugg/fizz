/**
 * 通用设置：界面语言 + 屏幕常亮 + 网络代理 + 默认打开方式 + 运行方式（原生 APK 有本机引擎时）。
 *
 * 通知、存储路径、远程访问与安全、软件更新都已经各自独立成页（见
 * `NotificationsTab` / `StorageTab` / `RemoteAccessTab` / `AboutTab`），
 * 默认打开方式也从独立的设置项收进这一页；其余只留日常交互偏好，
 * 按手机系统设置的「分组列表」呈现。
 */
import { Cpu, Languages, Sun } from 'lucide-react'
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
import { useFileOpenerDefaults } from '@fizz/agent-kit/shared/lib/file-opener-prefs'
import { ProxySection } from '@fizz/agent-kit/features/settings/ProxySection'
import { useMobileRuntimeMode } from '@/runtime/mode-context'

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

  const runtimeMode = useMobileRuntimeMode()
  const fileOpenerDefaults = useFileOpenerDefaults()
  const runtimeOptions = [
    { value: 'remote' as const, label: tr('连接已有服务端') },
    { value: 'local' as const, label: tr('使用本机引擎') }
  ]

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

      {runtimeMode?.localAvailable && (
        <div className="space-y-2">
          <SettingsGroup
            title={tr('运行环境')}
            description={tr('切换运行环境会保留两种环境各自的登录身份；只有身份失效时才需要重新登录。')}
            footer={runtimeMode.mode === 'local' ? tr('切换到远程会停止本机引擎及正在执行的任务，本机数据仍会保留。') : undefined}
          >
            <SettingsChoicePopover
              title={tr('运行方式')}
              icon={<Cpu className="size-3.5" />}
              value={runtimeMode.mode}
              valueLabel={runtimeOptions.find((option) => option.value === runtimeMode.mode)?.label ?? tr('连接已有服务端')}
              options={runtimeOptions}
              onSelect={(next) => void runtimeMode.switchMode(next)}
              disabled={runtimeMode.switching}
            />
          </SettingsGroup>
          {runtimeMode.switching && (
            <p role="status" className="px-1 text-xs leading-4 text-muted-foreground">
              {tr('正在切换运行环境…')}
            </p>
          )}
          {runtimeMode.error && (
            <p role="alert" className="px-1 text-xs leading-4 text-destructive">{runtimeMode.error}</p>
          )}
        </div>
      )}
    </SettingsPage>
  )
}
