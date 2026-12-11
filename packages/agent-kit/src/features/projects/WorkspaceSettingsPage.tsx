/** 项目设置的纯内容章节；弹窗、导航与滚动边界全部归唯一宿主。 */
import { useEffect, type ReactNode } from 'react'

export interface WorkspaceSettingsPageProps {
  onBusyChange?: (busy: boolean) => void
}

export function WorkspaceSettingsPage({
  title,
  description,
  children,
  actions,
  busy = false,
  onBusyChange
}: WorkspaceSettingsPageProps & {
  title?: ReactNode
  description: ReactNode
  children?: ReactNode
  actions?: ReactNode
  busy?: boolean
}) {
  useEffect(() => {
    onBusyChange?.(busy)
    return () => onBusyChange?.(false)
  }, [busy, onBusyChange])

  return (
    <section className="min-w-0 space-y-6" aria-busy={busy || undefined}>
      <header className="space-y-1.5">
        {title && <h3 className="text-sm font-medium text-foreground">{title}</h3>}
        <div className="text-xs leading-5 text-muted-foreground">{description}</div>
      </header>
      {children}
      {actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
    </section>
  )
}
