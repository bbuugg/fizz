/** 防回归：公共悬浮顶栏保留三个独立胶囊、会话标题槽位和安全区，不能退回整条实底或重复补偿状态栏。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('手机二级页顶部安全区', () => {
  it('默认补安全区，允许已由父层补偿的页面关闭', () => {
    const header = source('./MobileSubpageHeader.tsx')
    expect(header).toContain('safeAreaTop = true')
    expect(header).toContain("paddingTop: safeAreaTop ? 'var(--safe-area-inset-top, 0px)' : undefined")
  })

  it('定时任务详情由外层补安全区，设置页由各自顶栏补安全区', () => {
    const triggers = source('./MobileTriggersPage.tsx')
    expect(triggers).toContain("paddingTop: 'var(--safe-area-inset-top, 0px)'")
    expect(triggers).toMatch(/<MobileSubpageHeader\s+safeAreaTop=\{false\}/)
    const settingsPages = source('./MobileSettingsPages.tsx')
    expect(settingsPages).not.toContain('paddingTop')
    expect(settingsPages).not.toContain('safeAreaTop={false}')
    expect(source('../SettingsPage.tsx')).not.toContain("paddingTop: 'var(--safe-area-inset-top, 0px)'")
  })

  it('uses liquid glass buttons on a compact transparent header with accessible back navigation', () => {
    const header = source('./MobileSubpageHeader.tsx')
    expect(header).toContain('min-h-14 items-center gap-1.5 px-1.5')
    expect(header).toContain('bg-gradient-to-b from-background to-transparent')
    // 标题按整条顶栏绝对居中，不能被右侧缺省的操作区拉偏
    expect(header).toContain('pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-center px-[3.25rem]')
    expect(header).not.toMatch(/flex-1[^'"]*bg-gradient/)
    expect(header).toContain("import { LiquidGlassButton } from '@fizz/ui/liquid-glass'")
    expect(header).toContain('<LiquidGlassButton')
    expect(header).toContain('tone="contrast"')
    expect(header).toContain('export const MOBILE_HEADER_GLASS_BUTTON')
    // 右侧不再套一层 LiquidGlassSurface：右侧是返回 null 的面板菜单时不会留下空玻璃胶囊
    expect(header).not.toContain('LiquidGlassSurface,')
    expect(header).not.toContain('<LiquidGlassSurface')
    expect(header).toContain('min-h-10 min-w-10')
    expect(header).toContain('justify-center')
    expect(header).not.toContain('border-border/50')
    expect(header).not.toContain('backdrop-blur-xl')
    expect(header).toContain('aria-label={backLabel}')
    expect(header).toContain('onClick={onBack}')
    expect(header).toContain('focus-visible:outline-offset-2')
    expect(header).toContain('<ArrowLeft aria-hidden')
    expect(header).toContain('ref={titleSlotRef}')
    expect(header).toContain('data-slot="mobile-header-actions"')
  })

  it('keeps the real panel menu in a round target and uses a vertical ellipsis', () => {
    const appBar = source('./MobileAppBar.tsx')
    const menu = source('./MobilePanelActionsMenu.tsx')
    const triggers = source('./MobileTriggersPage.tsx')
    expect(appBar).toContain('titleSlotRef={headerSlotRef}')
    expect(appBar).toContain('triggerClassName="app-no-drag"')
    expect(menu).toContain("import { MOBILE_HEADER_GLASS_BUTTON } from '@/app/layout/MobileSubpageHeader'")
    expect(menu).toContain('<LiquidGlassButton')
    expect(menu).toContain('tone="contrast"')
    expect(menu).toContain('MOBILE_HEADER_GLASS_BUTTON')
    // 面板操作图标与左侧返回键、定时任务编辑键必须同一材质，不再叠灰底 hover 的普通 button
    expect(menu).not.toContain('hover:bg-white/25')
    expect(triggers).toContain('<LiquidGlassButton')
    expect(triggers).toContain('MOBILE_HEADER_GLASS_BUTTON')
    expect(menu).toContain('<EllipsisVertical aria-hidden')
    expect(menu).toContain('aria-expanded={open}')
    expect(menu).toContain('<ActionDrawer')
  })

  it('portals only the conversation title into the mobile header', () => {
    const conversation = source('../../../../../packages/agent-kit/src/features/chat/ConversationTab.tsx')
    expect(conversation).toContain('{titleInHeaderBar && mobileHeaderSlot')
    expect(conversation).toContain('<h1 className="truncate text-center text-base leading-5 font-medium text-foreground">{titleNode}</h1>')
    expect(conversation).not.toContain('iconData={workspace?.iconData}')
    expect(conversation).not.toContain('size-10 rounded-full text-base [&>img]:rounded-full')
    expect(conversation).not.toContain('text-xs leading-4 text-muted-foreground">{workspaceName}</p>')
  })
})
