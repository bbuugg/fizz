/**
 * 协作工具开关（按会话）：打开后内置 Agent 挂 `worker_*` 工具，外部 ACP Agent 通过
 * 内置 `fizz-workers` MCP 拿到同一组工具。
 *
 * 与 `BrowserPicker` 同款「只放图标、开 = 主题色、关 = 灰」的受控控件。
 */
import { CHAT_ICON_PILL } from '@fizz/agent-kit/features/chat/composer'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { Users } from 'lucide-react'
import { t } from '@fizz/i18n'

export interface CollaborationPickerProps {
  enabled: boolean
  onChange: (enabled: boolean) => void
  disabled?: boolean
}

export function CollaborationPicker({ enabled, onChange, disabled }: CollaborationPickerProps) {
  useT()
  return (
    <IconTip
      label={
        enabled
          ? t('协作工具：已开启（点击关闭）')
          : t('协作工具：已关闭（点击开启，下一轮生效）')
      }
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={enabled}
        aria-label={enabled ? t('关闭协作工具') : t('开启协作工具')}
        onClick={() => onChange(!enabled)}
        className={CHAT_ICON_PILL}
      >
        <Users
          className={cn(
            'size-3.5 shrink-0',
            enabled ? 'text-primary' : 'text-muted-foreground'
          )}
        />
      </button>
    </IconTip>
  )
}
