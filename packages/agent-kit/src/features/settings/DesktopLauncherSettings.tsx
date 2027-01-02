/**
 * 悬浮命令面板（仅 desktop 宿主显示）。
 *
 * - 开关与全局快捷键都由主进程持有（`launcher-prefs.json` + `globalShortcut`），这里只
 *   通过 `AgentHost.loadDesktopLauncher / saveDesktopLauncher` 读写；
 * - 开关留在「通用 → 悬浮命令面板」，全局快捷键录制行放到「快捷键 → 全局快捷键」：
 *   它和快捷键页里的应用内快捷键不是一套存储（主进程 `globalShortcut` vs 渲染端配置），
 *   但都属于「键位绑定」，放一起更好找；
 * - 录制新快捷键时通知主进程临时注销已注册的热键，否则按键会被系统直接截走（录 Alt+Space 时尤其明显）。
 */
import { useCallback, useEffect, useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { SettingsRow, SettingsSwitchRow } from '@fizz/ui/settings-navigation'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  getAgentHost,
  type DesktopLauncherSettings,
  type DesktopLauncherUpdate
} from '@fizz/agent-client/host'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { acceleratorFromEvent, formatShortcut } from '@fizz/agent-kit/shared/lib/shortcuts'
import { isUsableGlobalAccelerator } from '@fizz/agent-kit/shared/lib/global-shortcut'

const EMPTY_SETTINGS: DesktopLauncherSettings = {
  enabled: false,
  accelerator: '',
  registered: false,
  defaultAccelerator: ''
}

function useDesktopLauncher() {
  const tr = useT()
  const host = getAgentHost()
  const [settings, setSettings] = useState<DesktopLauncherSettings>(
    () => host.loadDesktopLauncher?.() ?? EMPTY_SETTINGS
  )
  const [busy, setBusy] = useState(false)

  const apply = useCallback(
    async (input: DesktopLauncherUpdate): Promise<void> => {
      if (!host.saveDesktopLauncher) return
      setBusy(true)
      try {
        const next = await host.saveDesktopLauncher(input)
        setSettings(next)
        if (next.error) toast.error(next.error)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : tr('保存失败'))
      } finally {
        setBusy(false)
      }
    },
    [host, tr]
  )

  return { host, settings, busy, apply }
}

/** 通用 → 悬浮命令面板：只放启停开关 */
export function DesktopLauncherSwitch() {
  const tr = useT()
  const { settings, busy, apply } = useDesktopLauncher()
  return (
    <SettingsSwitchRow
      id="desktop-launcher-enabled"
      icon={<Search className="size-3.5" />}
      title={tr('桌面悬浮命令面板')}
      description={tr('按全局快捷键在桌面上唤出搜索框，显示命令面板')}
      checked={settings.enabled}
      disabled={busy}
      onCheckedChange={(checked) => void apply({ enabled: checked })}
    />
  )
}

/** 快捷键 → 全局快捷键：悬浮命令面板的全局热键录制行 */
export function DesktopLauncherShortcutRow() {
  const tr = useT()
  const { host, settings, busy, apply } = useDesktopLauncher()
  const [recording, setRecording] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)

  // 录制：主进程临时挂起全局热键；捕获到合法组合立即保存，Esc 取消
  useEffect(() => {
    if (!recording) return
    setWarning(null)
    void host.setDesktopLauncherCapture?.(true)
    const handler = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape') {
        setRecording(false)
        setWarning(null)
        return
      }
      if (e.repeat) return
      // 修饰键单独按下只是组合的前缀（全局快捷键不接受单修饰键，所以等主键再结算）
      if (/^(Alt|Control|Shift|Meta)(Left|Right)?$/.test(e.code)) return
      const accelerator = acceleratorFromEvent(e)
      if (!accelerator) return
      if (!isUsableGlobalAccelerator(accelerator)) {
        setWarning(tr('请至少带上 Ctrl 或 Alt；也可用功能键（如 F1–F12）'))
        return
      }
      setRecording(false)
      setWarning(null)
      void apply({ accelerator })
    }
    window.addEventListener('keydown', handler, true)
    return () => {
      window.removeEventListener('keydown', handler, true)
      void host.setDesktopLauncherCapture?.(false)
    }
  }, [recording, apply, host, tr])

  const descriptionTone = recording
    ? warning ? 'text-destructive' : 'text-primary'
    : settings.error ? 'text-destructive' : 'text-muted-foreground'

  return (
    <>
      <SettingsRow
        title={tr('唤起快捷键')}
        description={
          <span className={descriptionTone}>
            {recording
              ? (warning ?? tr('按下按键组合…（Esc 取消）'))
              : settings.error
                ? settings.error
                : !settings.enabled
                  ? tr('悬浮命令面板已关闭')
                  : tr('系统级生效（应用不在前台时）')}
          </span>
        }
        trailing={
          <Button
            size="sm"
            variant={recording ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => {
              setWarning(null)
              setRecording((current) => !current)
            }}
            className="min-w-28 shrink-0 justify-center text-[0.75rem] font-medium tabular-nums"
          >
            {recording ? tr('按下按键…') : formatShortcut(settings.accelerator) || tr('点击设置')}
          </Button>
        }
      />
      {settings.accelerator !== settings.defaultAccelerator && (
        <div className="flex justify-end px-3.5 py-2.5">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void apply({ accelerator: settings.defaultAccelerator })}
          >
            <RotateCcw className="size-3.5" />
            {tr('恢复默认')}
          </Button>
        </div>
      )}
    </>
  )
}
