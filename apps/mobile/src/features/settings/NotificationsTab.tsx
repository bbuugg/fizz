/**
 * 通知设置：独立一页（结束通知 / 系统通知权限 / 通知音效）。
 *
 * 从「通用 → 交互与通知」拆出：通知是一类完整任务，有自己的授权状态与音效设置，
 * 混在通用里会让页面越堆越长，也不符合系统设置「一个主题一页」的入口模型。
 */
import { useEffect, useState } from 'react'
import { Bell, ShieldCheck } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow, SettingsSwitchRow } from '@fizz/ui/settings-navigation'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  notifyPermission,
  notifySupported,
  refreshNotifyPermission,
  requestNotifyPermission,
  saveNotifyEnabled,
  useNotifyEnabled,
  type NotifyPermissionResult
} from '@fizz/agent-kit/shared/lib/notify'
import { isNativeShell } from '@fizz/agent-kit/shared/lib/native-notify'
import { NotificationSoundSettings } from './NotificationSoundSettings'

export function NotificationsTab() {
  const tr = useT()
  const nativeShell = isNativeShell()
  const supported = notifySupported()
  const notifyEnabled = useNotifyEnabled()
  const [permission, setPermission] = useState<NotifyPermissionResult>(notifyPermission)

  useEffect(() => {
    if (!nativeShell) return
    let alive = true
    void refreshNotifyPermission().then((next) => {
      if (alive) setPermission(next)
    })
    return () => {
      alive = false
    }
  }, [nativeShell])

  /** 开：偏好先置上（前台 toast 不需要授权），再顺手申请系统通知权限。 */
  const onToggle = async (next: boolean): Promise<void> => {
    if (!next) {
      saveNotifyEnabled(false)
      return
    }
    saveNotifyEnabled(true)
    if (supported && permission !== 'granted') {
      const result = await requestNotifyPermission()
      setPermission(result)
    }
  }

  return (
    <SettingsPage>
      <SettingsGroup
        title={tr('结束通知')}
        description={tr('任务结束、等待确认或回答时提醒一次。')}
        footer={nativeShell ? tr('安卓端为本地通知，App 被系统清理后收不到。') : undefined}
      >
        <SettingsSwitchRow
          id="notify-enabled"
          icon={<Bell className="size-3.5" />}
          title={tr('结束通知')}
          description={tr('后台发系统通知，前台弹应用内提示')}
          checked={notifyEnabled}
          onCheckedChange={(next) => void onToggle(next)}
        />
        {notifyEnabled && (supported ? (
          <>
            {permission === 'denied' && (
              <SettingsRow
                icon={<ShieldCheck className="size-3.5" />}
                title={tr('系统通知权限')}
                description={nativeShell
                  ? tr('已被系统关闭，请到系统设置中允许 Fizz 通知')
                  : tr('已被浏览器拒绝，请到站点设置中允许「通知」')}
              />
            )}
            {(permission === 'default' || permission === 'stuck') && (
              <SettingsRow
                icon={<ShieldCheck className="size-3.5" />}
                title={nativeShell ? tr('系统通知权限') : tr('浏览器通知权限')}
                description={permission === 'stuck'
                  ? tr('弹窗被浏览器拦截，请到站点设置手动允许「通知」')
                  : tr('授权系统通知，用于后台提醒')}
                trailing={(
                  <Button size="sm" variant="outline" onClick={() => void onToggle(true)}>
                    {permission === 'stuck'
                      ? tr('再试一次')
                      : nativeShell
                        ? tr('开启系统通知')
                        : tr('授权浏览器通知')}
                  </Button>
                )}
              />
            )}
          </>
        ) : (
          <SettingsRow
            icon={<ShieldCheck className="size-3.5" />}
            title={tr('系统通知权限')}
            description={tr('当前环境不支持系统通知，仅显示应用内提示')}
          />
        ))}
      </SettingsGroup>

      {notifyEnabled && (
        <SettingsGroup title={tr('通知音效')}>
          <NotificationSoundSettings nativeShell={nativeShell} />
        </SettingsGroup>
      )}
    </SettingsPage>
  )
}
