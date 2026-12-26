/** 防回归：设置首页是分页器的一级页面（能滑动进入），设置项是压在外壳页面栈上的独立页面；任何入口都能直达任意设置项。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const settingsPages = read('./MobileSettingsPages.tsx')
const settingsStack = read('../SettingsPage.tsx')
const shell = read('../app-shell.tsx')

describe('mobile settings standalone pages', () => {
  it('renders settings home and each settings item as ordinary stack pages', () => {
    expect(settingsPages).toContain('export function MobileSettingsHomePage')
    expect(settingsPages).toContain('export function MobileSettingsDetailPage')
    expect(settingsPages).toContain('<MobileSubpageHeader')
    expect(settingsStack).toContain('pages.map((page) => ({')
    expect(settingsStack).toContain('<MobileSettingsDetailPage')
    expect(settingsStack).not.toContain('MobileSettingsHomePage')
    expect(settingsStack).toContain('onBack: onPop')
    expect(settingsStack).not.toContain('initial:')
    expect(settingsStack).not.toContain('SettingsLevel')
    expect(settingsStack).not.toContain('startsWith')
  })

  it('keeps the stack overlay transparent so the page slides over its source screen', () => {
    expect(settingsStack).toContain('className="pointer-events-none absolute inset-0 z-[110] text-foreground"')
    expect(settingsStack).toContain("layerClassName: 'pointer-events-auto bg-muted'")
    expect(settingsStack).not.toContain('baseClassName')
  })

  it('does not keep the pager disabled while a closed detail page is still animating out', () => {
    expect(shell).toContain('const settingsDetailOpen = settingsPages.some((page) => page.open !== false)')
  })

  it('keeps the settings detail stack in the shell so any entry can push any settings page', () => {
    expect(shell).toContain('const pushSettingsPage = useCallback((tab: string')
    expect(shell).toContain('const popSettingsPage = useCallback')
    expect(shell).toContain('pushSettingsPage(settingsTab)')
    expect(shell).toContain('<SettingsStack')
    expect(shell).toContain('onOpenTab={pushSettingsPage}')
    expect(shell).toContain('onPop={popSettingsPage}')
    expect(shell).toContain('settingsPagesRef.current.some((page) => page.open !== false)')
    expect(shell).toContain('popSettingsPage()')
  })

  it('any nested settings level is pushed as its own stack page with the shared mobile header', () => {
    expect(settingsStack).toContain('subpage={page.subpage}')
    expect(settingsStack).toContain('params={page.params}')
    expect(settingsStack).toContain('onPushPage={onPushPage}')
    expect(settingsPages).toContain('<MobileSubpageHeader')
    expect(settingsPages).toContain('SettingsPageHeaderProvider')
    expect(settingsPages).not.toContain('SettingsSubpageHeader')
    expect(settingsPages).toContain('openSubpage: (nextSubpage, target) =>')
    expect(shell).toContain('subpage?: string; params?: Record<string, string>')
    expect(shell).toContain('onPushPage={pushSettingsPage}')
  })

  it('设置首页滚动区底部给底部胶囊导航留出让位空间，和首页列表一致', () => {
    // 一级页面显示底部胶囊导航，最后一项必须能滚到胶囊上方，不能只让手势条安全区
    const homeStart = settingsPages.indexOf('export function MobileSettingsHomePage')
    const detailStart = settingsPages.indexOf('export function MobileSettingsDetailPage')
    const homePage = settingsPages.slice(homeStart, detailStart)
    expect(homePage).toContain("style={{ paddingBottom: 'var(--mobile-bottom-nav-space)' }}")
    expect(homePage).not.toContain('${SCROLL_BOTTOM}')
    // 一级页面不显示返回键：顶栏和首页 / 定时任务一样是左侧大文字标题，不再用二级页顶栏
    expect(homePage).not.toContain('onBack')
    expect(homePage).not.toContain('backLabel')
    expect(homePage).not.toContain('<MobileSubpageHeader')
    expect(homePage).toContain('text-[1.375rem] leading-8 font-semibold text-foreground')
    expect(homePage).toContain("style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}")
    // 详情页是压在上面的独立页面栈，不显示底部胶囊导航，仍只让手势条安全区
    expect(settingsPages.slice(detailStart)).toContain('${SCROLL_BOTTOM}')
  })

  it('keeps settings home as an ordinary first-level pager page with no bespoke switching logic', () => {
    expect(shell).toContain('useState<MobileBottomTab>("home")')
    expect(shell).toContain('value={bottomTab}')
    expect(shell).toContain('key: "settings"')
    expect(shell).toContain('<MobileSettingsHomePage')
    expect(shell).toContain('groups={settingsData.groups}')
    expect(shell).toContain('active={bottomTab}')
    expect(shell).not.toContain('pushSettingsPage(null)')
    expect(shell).not.toContain('settingsTabOpen')
    expect(shell).not.toContain('settingsReturnRef')
  })
})
