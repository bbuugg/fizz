/**
 * 设置子页顶栏右侧的「新增」按钮：液态玻璃圆形加号。
 * 手机端经 `SettingsPageHeaderPortal` 挂到公共顶栏，桌面端传入内联标题栏的 `right`。
 */
import { Plus } from 'lucide-react'
import { LiquidGlassButton } from '@fizz/ui/liquid-glass'

export function SettingsHeaderAddButton({
  label,
  onClick
}: {
  label: string
  onClick: () => void
}) {
  return (
    <LiquidGlassButton
      tone="contrast"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex min-h-10 min-w-10 shrink-0 items-center justify-center p-0 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <Plus className="size-5" />
    </LiquidGlassButton>
  )
}
