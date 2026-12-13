/**
 * 还原初始提交 40c69588 的 SettingsDialog 导航与内容壳：桌面两栏，手机菜单 / 详情两级。
 * 两种形态只改变同一棵树的布局；缩放窗口不重挂表单，草稿和进行中的请求都保留。
 */
import { useEffect, useRef, type ReactNode } from 'react'
import {
  SettingsDetailHeader,
  SettingsNavList,
  type SettingsNavigationGroup,
  type SettingsNavigationItem
} from '@fizz/ui/settings-navigation'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

export function WorkspaceSettingsPanel({
  groups, value, isMobile, menuOpen, busy, onSelect, onBack, children
}: {
  groups: readonly SettingsNavigationGroup[]
  value: string
  isMobile: boolean
  menuOpen: boolean
  busy: boolean
  onSelect: (item: SettingsNavigationItem) => void
  onBack: () => void
  children?: ReactNode
}) {
  const tr = useT()
  const navRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const previous = useRef({ value, isMobile, menuOpen })
  const title = groups.flatMap((group) => group.items).find((item) => item.id === value)?.label ?? ''

  useEffect(() => {
    const before = previous.current
    previous.current = { value, isMobile, menuOpen }
    if (before.value === value && before.isMobile === isMobile && before.menuOpen === menuOpen) return
    // 手机两屏互为 inert：切换后把焦点送回在场的一屏，而不是留在刚被隐藏的按钮上。
    if (isMobile && menuOpen) {
      const buttons = navRef.current?.querySelectorAll<HTMLButtonElement>('[data-settings-item]')
      Array.from(buttons ?? []).find((button) => button.dataset.settingsItem === value)?.focus({ preventScroll: true })
    } else if (isMobile) {
      headingRef.current?.focus({ preventScroll: true })
    } else if (before.isMobile) {
      contentRef.current?.focus({ preventScroll: true })
    }
  }, [value, isMobile, menuOpen])

  return (
    <div className={cn(
      'flex min-h-0 flex-1',
      isMobile ? 'relative overflow-hidden' : 'h-[60dvh] gap-2'
    )} aria-busy={busy || undefined}>
      <nav
        ref={navRef}
        aria-label={tr('项目设置')}
        className={cn(
          'overflow-auto no-scrollbar',
          isMobile
            ? cn(
                'absolute inset-y-0 left-0 w-full px-1 pb-1 transition-transform duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
                menuOpen ? 'translate-x-0' : '-translate-x-[20%]'
              )
            : 'w-44 shrink-0 py-1 pr-1'
        )}
        aria-hidden={isMobile && !menuOpen || undefined}
        inert={isMobile && !menuOpen || undefined}
      >
        <SettingsNavList
          groups={groups} value={value} drillDown={isMobile} disabled={busy} onSelect={onSelect}
          className={isMobile ? '[&_button>svg:first-child]:mr-1.5' : '[&_button]:min-h-0 [&_button]:gap-1.5'}
        />
      </nav>

      <div
        ref={contentRef}
        data-workspace-settings-detail=""
        tabIndex={-1}
        className={cn(
          'flex min-w-0 flex-col outline-none',
          isMobile
            ? cn(
                'absolute inset-y-0 w-full overflow-hidden rounded-lg bg-surface-1 px-1 pb-1 transition-[left] duration-250 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
                menuOpen ? 'left-full' : 'left-0'
              )
            : 'flex-1 rounded-lg bg-background p-3'
        )}
        aria-hidden={isMobile && menuOpen || undefined}
        inert={isMobile && menuOpen || undefined}
      >
        <div hidden={!isMobile}>
          <SettingsDetailHeader
            title={title} backLabel={tr('返回项目设置')} onBack={onBack}
            disabled={busy} headingRef={headingRef} className="mb-3"
          />
        </div>
        {children}
      </div>
    </div>
  )
}
