/** 设置导航原语：系统与项目共用分组行、选中态和返回标题；不读取任何业务状态。 */
import type { ComponentType, ReactNode, Ref } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from 'cn'

export interface SettingsNavigationItem {
  id: string
  label: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  action?: () => void
  tone?: 'destructive'
}

export interface SettingsNavigationGroup {
  title?: string
  items: readonly SettingsNavigationItem[]
}

export function SettingsNavList({
  groups, value, onSelect, drillDown = false, disabled = false, className
}: {
  groups: readonly SettingsNavigationGroup[]
  value?: string
  onSelect: (item: SettingsNavigationItem) => void
  drillDown?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <div data-slot="settings-nav-list" className={cn('space-y-4', className)}>
      {groups.map((group) => (
        <div key={group.title ?? group.items[0]?.id}>
          {group.title && <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group.title}</div>}
          <ul>
            {group.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  data-settings-item={item.id}
                  aria-current={!item.action && value === item.id ? 'page' : undefined}
                  disabled={disabled}
                  onClick={() => onSelect(item)}
                  className={cn(
                    'mb-0.5 flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors active:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50',
                    drillDown ? 'py-2.5' : 'py-1.5',
                    !item.action && value === item.id
                      ? 'bg-primary-subtle text-foreground'
                      : item.tone === 'destructive'
                        ? 'text-destructive hover:bg-primary-soft'
                        : 'text-muted-foreground hover:bg-primary-soft hover:text-foreground'
                  )}
                >
                  <item.icon aria-hidden className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {drillDown && !item.action && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** 设置页统一根容器：所有表单页共用同一组间距。 */
export function SettingsPage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-slot="settings-page" className={cn('space-y-6', className)}>
      {children}
    </div>
  )
}

/** 设置页内的功能分组：小标题 + 卡片容器，把同一类设置收在一起。 */
export function SettingsSectionGroup({
  title,
  description,
  children,
  className
}: {
  title: string
  description?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section data-slot="settings-section-group" className={cn('space-y-2.5', className)}>
      <div className="space-y-0.5">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {description && <p className="text-xs leading-4 text-muted-foreground">{description}</p>}
      </div>
      <div className="space-y-4 rounded-lg border border-border/60 p-4">{children}</div>
    </section>
  )
}

export function SettingsDetailHeader({ title, backLabel, onBack, disabled, headingRef, className }: {
  title: string
  backLabel: string
  onBack: () => void
  disabled?: boolean
  headingRef?: Ref<HTMLHeadingElement>
  className?: string
}) {
  return (
    <div data-slot="settings-detail-header" className={cn('mb-2 flex shrink-0 items-center gap-1', className)}>
      <button
        type="button"
        aria-label={backLabel}
        disabled={disabled}
        onClick={onBack}
        className="-ml-2 mr-1 flex min-h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-primary-soft hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <ChevronLeft aria-hidden className="size-4" />
      </button>
      <h2 ref={headingRef} tabIndex={-1} className="min-w-0 truncate rounded-sm text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{title}</h2>
    </div>
  )
}
