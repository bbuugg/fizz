/**
 * 共享浏览器的图标操作栏。
 *
 * 整条栏**只有图标**（`ToolButton`：label 进 title / aria-label）。这一排最多十个动作，
 * 带文字在窄屏会折成两三行、把内容区往下顶；图标 + 悬停提示 + 分组细线足够扫视。
 *
 * 具体有哪些动作由组合体按 `BrowserSource` 的能力拼（下载 / 剪贴板 / 重命名 / 删除 /
 * 属性 / 批量重命名 / 压缩 / 解压 / 取消），本地与 SFTP 用同一套顺序。
 */
import { ActionDivider, ToolButton } from '@fizz/agent-kit/features/file-browser/browser-tile'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@fizz/ui/context-menu'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export interface BrowserAction {
  key: string
  icon: React.ReactNode
  label: string
  disabled?: boolean
  danger?: boolean
  /** 在这一项前面画一条分组细线 */
  dividerBefore?: boolean
  onClick: () => void
}

export function BrowserSelectionBar({
  count,
  actions,
  label,
  blankMenu
}: {
  count: number
  actions: BrowserAction[]
  /** 左侧文案（默认「已选 N 项」；回收站传「N 项已删除 · 选中 M」） */
  label?: string
  /**
   * 空白处右键菜单（与内容区空白处同一份）：右击「已选 N 项」这条操作栏的空白处
   * 也能弹出新建 / 粘贴 / 上传 / 刷新等目录级菜单。不传则只是普通操作栏（回收站）。
   */
  blankMenu?: React.ReactNode
}): React.JSX.Element {
  const t = useT()
  const bar = (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-3 py-1">
      <span className="shrink-0 text-xs text-muted-foreground">{label ?? t('已选 {count} 项', { count })}</span>
      <div className="ml-auto flex flex-wrap items-center gap-0.5">
        {actions.map((action) => (
          <span key={action.key} className="flex items-center gap-0.5">
            {action.dividerBefore ? <ActionDivider /> : null}
            <ToolButton
              icon={action.icon}
              label={action.label}
              disabled={action.disabled}
              danger={action.danger}
              onClick={action.onClick}
            />
          </span>
        ))}
      </div>
    </div>
  )
  if (!blankMenu) return bar
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{bar}</ContextMenuTrigger>
      <ContextMenuContent className="w-56">{blankMenu}</ContextMenuContent>
    </ContextMenu>
  )
}
