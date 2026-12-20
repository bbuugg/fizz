/** 防回归：从其它页面以指定分组打开设置后，设置初始详情右滑 / 返回键应回到来源页。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const settingsLayout = readFileSync(new URL('./MobileSettingsLayout.tsx', import.meta.url), 'utf8')
const settingsPage = readFileSync(new URL('../SettingsPage.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../app-shell.tsx', import.meta.url), 'utf8')
const pageStack = readFileSync(new URL('./MobilePageStack.tsx', import.meta.url), 'utf8')
const swipeBack = readFileSync(new URL('./SwipeBackLayer.tsx', import.meta.url), 'utf8')

describe('mobile settings return context', () => {
  it('routes the initial settings detail back to its previous full-screen context', () => {
    expect(settingsLayout).toContain('onReturnToPreviousView?: () => void')
    expect(settingsLayout).toContain('top.key.startsWith(\'initial:\')')
    expect(settingsLayout).toContain('onBack: level.key.startsWith(\'initial:\')')
    expect(settingsLayout).toContain('onBack={backFromTop}')
    expect(settingsPage).toContain('onReturnToPreviousView={onReturnToPreviousView}')
    expect(shell).toContain('settingsReturnRef.current = { screen: mobileScreen, triggers: triggersOpen }')
    expect(shell).toContain('setMobileScreen(previous.screen)')
    expect(shell).toContain("settingsOpen && settingsReturnRef.current?.screen === 'content'")
    expect(swipeBack).toContain("!active && exitImmediately && 'transition-none'")
  })

  it('mounts the requested settings group directly without an intermediate settings-home frame', () => {
    expect(settingsPage).toContain("key={initialTab ?? 'settings-root'}")
    expect(settingsLayout).toContain("[{ key: `initial:${initialTab}`")
    expect(settingsLayout).not.toContain('useEffect(() => {\n    if (!initialTab) return')
    expect(settingsLayout).toContain('animateOnMount: !level.key.startsWith(\'initial:\')')
    expect(pageStack).toContain('animateOnMount={page.animateOnMount}')
    expect(swipeBack).toContain('!active || !animateOnMount')
  })
})
