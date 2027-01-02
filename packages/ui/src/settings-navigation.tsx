/** 设置导航原语：系统与项目共用分组行、选中态和返回标题；不读取任何业务状态。 */
import type { ComponentType, ReactNode, Ref } from 'react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from 'cn'
import { Switch } from './switch'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './dialog'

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
  groups, value, onSelect, drillDown = false, grouped = false, disabled = false, className
}: {
  groups: readonly SettingsNavigationGroup[]
  value?: string
  onSelect: (item: SettingsNavigationItem) => void
  drillDown?: boolean
  /** 手机设置首页式分组：每个分组一张圆角边框卡片，行间分隔线，与内容页 `SettingsGroup` 一致 */
  grouped?: boolean
  disabled?: boolean
  className?: string
}) {
  const renderItem = (item: SettingsNavigationItem) => {
    const selected = !item.action && value === item.id
    return (
      <li key={item.id}>
        <button
          type="button"
          data-settings-item={item.id}
          aria-current={selected ? 'page' : undefined}
          disabled={disabled}
          onClick={() => onSelect(item)}
          className={cn(
            grouped
              ? 'flex min-h-12 w-full items-center gap-3 px-3.5 py-3 text-left text-sm transition-colors hover:bg-primary-soft active:bg-primary-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50'
              : 'mb-0.5 flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors active:bg-primary-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50',
            !grouped && (drillDown ? 'py-2.5' : 'py-1.5'),
            selected
              ? 'bg-primary-subtle text-foreground'
              : item.tone === 'destructive'
                ? grouped
                  ? 'text-destructive hover:bg-destructive/5'
                  : 'text-destructive hover:bg-primary-soft'
                : grouped
                  ? 'text-foreground'
                  : 'text-muted-foreground hover:bg-primary-soft hover:text-foreground'
          )}
        >
          <item.icon aria-hidden className={cn('size-4 shrink-0', grouped && 'text-muted-foreground')} />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {drillDown && !item.action && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
        </button>
      </li>
    )
  }

  if (grouped) {
    return (
      <div data-slot="settings-nav-list" className={cn('space-y-5', className)}>
        {groups.map((group) => (
          <section key={group.title ?? group.items[0]?.id} className="space-y-2">
            {group.title && (
              <h3 className="px-1 text-xs font-medium text-muted-foreground">{group.title}</h3>
            )}
            <ul className="overflow-hidden rounded-xl bg-card">
              {group.items.map(renderItem)}
            </ul>
          </section>
        ))}
      </div>
    )
  }

  return (
    <div data-slot="settings-nav-list" className={cn('space-y-4', className)}>
      {groups.map((group) => (
        <div key={group.title ?? group.items[0]?.id}>
          {group.title && <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group.title}</div>}
          <ul>{group.items.map(renderItem)}</ul>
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
      <div className="space-y-4 rounded-xl border border-border/60 bg-card p-4">{children}</div>
    </section>
  )
}

export function SettingsDetailHeader({ title, backLabel, onBack, disabled, headingRef, left, right, className }: {
  title: string
  backLabel: string
  onBack: () => void
  disabled?: boolean
  headingRef?: Ref<HTMLHeadingElement>
  left?: ReactNode
  right?: ReactNode
  className?: string
}) {
  return (
    <div data-slot="settings-detail-header" className={cn('mb-2 flex shrink-0 items-center gap-1', className)}>
      <button
        type="button"
        aria-label={backLabel}
        disabled={disabled}
        onClick={onBack}
        className="-ml-2 mr-1 flex min-h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <ChevronLeft aria-hidden className="size-4" />
      </button>
      {left}
      <h2 ref={headingRef} tabIndex={-1} className="min-w-0 truncate rounded-sm text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{title}</h2>
      {right && <div className="ml-auto flex shrink-0 items-center gap-1">{right}</div>}
    </div>
  )
}

/** 手机系统设置式分组：圆角边框容器 + 可选分组标题与底部说明（行间不画分隔线）。 */
export function SettingsGroup({
  title,
  description,
  footer,
  action,
  children,
  className
}: {
  title?: ReactNode
  description?: ReactNode
  footer?: ReactNode
  /** 标题 / 说明右侧的动作控件（如恢复默认） */
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section data-slot="settings-group" className={cn('space-y-2', className)}>
      {(title || description) && (
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="min-w-0 flex-1 space-y-0.5">
            {title && <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>}
            {description && <p className="text-xs leading-4 text-muted-foreground">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
        {children}
      </div>
      {footer && <p className="px-1 text-xs leading-4 text-muted-foreground">{footer}</p>}
    </section>
  )
}

export interface SettingsRowProps {
  title: ReactNode
  description?: ReactNode
  /** 右侧摘要值（当前值 / 状态），点击进入时通常配合箭头 */
  value?: ReactNode
  /** 左侧可选图标 */
  icon?: ReactNode
  /** 有它整行就是可点按钮；没有就是静态展示行 */
  onClick?: () => void
  /** 右侧自定义控件（如 Switch）；给了它默认不再画箭头 */
  trailing?: ReactNode
  /** 显式控制右侧箭头；默认有 onClick 且没有 trailing 时显示 */
  chevron?: boolean
  /** 危险动作行（删除 / 清空） */
  destructive?: boolean
  disabled?: boolean
  /** 给整行按钮补一个明确的读屏名称（标题本身是复合内容时用） */
  ariaLabel?: string
  className?: string
}

/** 系统设置式列表行：左侧标题 / 说明，右侧摘要值、控件或进入箭头。 */
export function SettingsRow({
  title,
  description,
  value,
  icon,
  onClick,
  trailing,
  chevron,
  destructive = false,
  disabled = false,
  ariaLabel,
  className
}: SettingsRowProps) {
  const showChevron = chevron ?? (!!onClick && !trailing)
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className={cn('flex items-center gap-1.5 text-sm break-words', destructive ? 'text-destructive' : 'text-foreground')}>
          {icon && (
            <span aria-hidden className="shrink-0 text-muted-foreground">
              {icon}
            </span>
          )}
          <span className="min-w-0">{title}</span>
        </span>
        {description && (
          <span className="mt-0.5 block text-xs leading-4 break-words text-muted-foreground">
            {description}
          </span>
        )}
      </span>
      {value !== undefined && value !== null && value !== '' && (
        <span className="max-w-[45%] shrink-0 truncate text-right text-sm text-muted-foreground">{value}</span>
      )}
      {trailing}
      {showChevron && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
    </>
  )
  const classes = cn(
    'flex min-h-11 w-full items-center gap-3 px-3.5 py-3 text-left',
    onClick && 'transition-colors hover:bg-primary-soft active:bg-primary-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50',
    className
  )
  if (onClick) {
    return (
      <button type="button" aria-label={ariaLabel} disabled={disabled} onClick={onClick} className={classes}>
        {body}
      </button>
    )
  }
  return <div className={classes}>{body}</div>
}

/** 开关行：整行说明 + 右侧 Switch，标签与开关通过 id 关联。 */
export function SettingsSwitchRow({
  id,
  title,
  description,
  icon,
  checked,
  onCheckedChange,
  disabled = false,
  className
}: {
  id: string
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex min-h-11 items-center gap-3 px-3.5 py-3', className)}>
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="flex items-center gap-1.5 text-sm break-words text-foreground">
          {icon && (
            <span aria-hidden className="shrink-0 text-muted-foreground">
              {icon}
            </span>
          )}
          <span className="min-w-0">{title}</span>
        </span>
        {description && (
          <span className="mt-0.5 block text-xs leading-4 break-words text-muted-foreground">
            {description}
          </span>
        )}
      </label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={typeof title === 'string' ? title : undefined}
      />
    </div>
  )
}

export interface SettingsChoiceOption {
  value: string
  label: ReactNode
  description?: ReactNode
}

/** 选择页 / 底部选择面板里的单选列表：整行可点，当前项右侧打勾。 */
export function SettingsChoiceList({
  options,
  value,
  onSelect,
  disabled = false,
  className
}: {
  options: readonly SettingsChoiceOption[]
  value: string
  onSelect: (value: string) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <div data-slot="settings-choice-list" className={cn('overflow-hidden rounded-xl bg-card', className)}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onSelect(option.value)}
            className="flex min-h-11 w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-primary-soft active:bg-primary-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{option.label}</span>
              {option.description && (
                <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">{option.description}</span>
              )}
            </span>
            {selected && <Check aria-hidden className="size-4 shrink-0 text-primary" />}
          </button>
        )
      })}
    </div>
  )
}

/** 选择项页头：手机 / 桌面的钻取页都用同一条「返回 + 标题」。 */
export function SettingsSubpageHeader({
  title,
  backLabel,
  onBack,
  disabled,
  left,
  right,
  className
}: {
  title: string
  backLabel: string
  onBack: () => void
  disabled?: boolean
  left?: ReactNode
  right?: ReactNode
  className?: string
}) {
  return (
    <SettingsDetailHeader
      title={title}
      backLabel={backLabel}
      onBack={onBack}
      disabled={disabled}
      left={left}
      right={right}
      className={className}
    />
  )
}

/** 值行：只读摘要（状态 / 当前选择），与可点击的 `SettingsRow` 区分开。 */
export function SettingsValueRow({
  title,
  description,
  value,
  className
}: {
  title: ReactNode
  description?: ReactNode
  value?: ReactNode
  className?: string
}) {
  return <SettingsRow title={title} description={description} value={value} className={className} />
}

/** 动作行：整行执行一次操作；`destructive` 用红色文字，二次确认由调用方负责。 */
export function SettingsActionRow({
  title,
  description,
  destructive = false,
  disabled = false,
  onClick,
  className
}: {
  title: ReactNode
  description?: ReactNode
  destructive?: boolean
  disabled?: boolean
  onClick: () => void
  className?: string
}) {
  return (
    <SettingsRow
      title={title}
      description={description}
      destructive={destructive}
      disabled={disabled}
      onClick={onClick}
      className={className}
    />
  )
}

/**
 * 底部选择面板：选项列表与「选择页」共用同一份单选行，当前项打勾。
 * 选项少时用面板，选项多 / 需要说明时用独立选择页（`SettingsChoiceList`）。
 */
export function SettingsChoiceSheet({
  open,
  onOpenChange,
  title,
  options,
  value,
  onSelect,
  disabled = false
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  options: readonly SettingsChoiceOption[]
  value: string
  onSelect: (value: string) => void
  disabled?: boolean
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <SettingsChoiceList
          options={options}
          value={value}
          onSelect={(next) => {
            onSelect(next)
            onOpenChange(false)
          }}
          disabled={disabled}
        />
      </DialogContent>
    </Dialog>
  )
}
