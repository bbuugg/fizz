/** 防回归：公共顶栏遮住下层文字，设置页与安全区同色，保留玻璃按钮和会话标题槽位。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('手机二级页顶部安全区', () => {
  it('各页顶栏在正文上层，避免正文背景盖住玻璃按钮下沿的投影', () => {
    for (const name of ['MobileSubpageHeader', 'MobileHomeBar', 'MobilePluginsPage', 'MobileTriggersPage', 'MobileSettingsPages']) {
      const header = source(`./${name}.tsx`).split('<header')[1].split('</header>')[0]
      expect(header.split('>')[0], name).toContain('z-10')
    }
  })

  it('默认补安全区，允许已由父层补偿的页面关闭', () => {
    const header = source('./MobileSubpageHeader.tsx')
    expect(header).toContain('safeAreaTop = true')
    expect(header).toContain("paddingTop: safeAreaTop ? 'var(--safe-area-inset-top, 0px)' : undefined")
  })

  it('定时任务详情由外层补安全区，设置首页由自身顶栏补安全区，设置详情仍用公共顶栏', () => {
    const triggers = source('./MobileTriggersPage.tsx')
    expect(triggers).toContain("paddingTop: 'var(--safe-area-inset-top, 0px)'")
    expect(triggers).toMatch(/<MobileSubpageHeader\s+safeAreaTop=\{false\}/)
    const settingsPages = source('./MobileSettingsPages.tsx')
    expect(settingsPages).toContain("style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}")
    expect(settingsPages).not.toContain('safeAreaTop={false}')
    expect(settingsPages).toContain('<MobileSubpageHeader')
    expect(settingsPages).toContain('title={title}')
    expect(source('../SettingsPage.tsx')).not.toContain("paddingTop: 'var(--safe-area-inset-top, 0px)'")
  })

  it('底色覆盖整个顶栏和安全区，设置详情沿用页面实底，内层不再覆盖它', () => {
    const header = source('./MobileSubpageHeader.tsx').split('<header')[1].split('</header>')[0]
    expect(header.split('>')[0]).toMatch(/cn\('[^']*bg-background', className\)/)
    expect(header.slice(header.indexOf('>'))).not.toContain('bg-background')
    const detail = source('./MobileSettingsPages.tsx').split('export function MobileSettingsDetailPage')[1]
    expect(detail).toMatch(/<div className="[^"]*bg-muted[^"]*">\s*<MobileSubpageHeader\s+className="bg-inherit"/)
  })

  it('uses liquid glass buttons on a compact header with accessible back navigation', () => {
    const header = source('./MobileSubpageHeader.tsx')
    expect(header).toContain('min-h-14 items-center gap-1.5 px-1.5')
    expect(header).not.toContain('bg-gradient')
    expect(source('./MobileAppBar.tsx')).toMatch(/isConversationTabKey\(activeTab\)\s*\?\s*'bg-gradient-to-b from-background to-transparent'/)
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
    expect(header).toContain('aria-label={backAriaLabel}')
    expect(header).toContain('const backAriaLabel = backLabel ??')
    expect(header).toContain('onClick={onBack}')
    expect(header).toContain('{onBack ? (')
    // 一级页不传 onBack 时不渲染返回键
    expect(header).toContain(') : null}')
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
