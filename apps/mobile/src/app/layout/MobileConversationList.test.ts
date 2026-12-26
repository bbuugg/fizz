/** 防回归：手机首页使用独立会话列表（不复用桌面 AgentSidebar），大图标在左、文字可换行、已归档置顶。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const list = readFileSync(new URL('./MobileConversationList.tsx', import.meta.url), 'utf8')
const animatedList = readFileSync(new URL('./MobileAnimatedList.tsx', import.meta.url), 'utf8')
const homeBar = readFileSync(new URL('./MobileHomeBar.tsx', import.meta.url), 'utf8')
const bottomNav = readFileSync(new URL('./MobileBottomNav.tsx', import.meta.url), 'utf8')
const appBar = readFileSync(new URL('./MobileAppBar.tsx', import.meta.url), 'utf8')
const shell = readFileSync(new URL('../app-shell.tsx', import.meta.url), 'utf8')
const filterGestures = readFileSync(new URL('./use-mobile-filter-gestures.ts', import.meta.url), 'utf8')

describe('mobile conversation list', () => {
  it('is a dedicated mobile list instead of reusing AgentSidebar', () => {
    expect(list).not.toContain('AgentSidebar')
    expect(list).not.toContain('HomeShell')
    expect(list).toContain('MobileConversationList')
    expect(list).toContain('ActionDrawerTrigger')
    expect(list).toContain('useRunningConversations')
  })

  it('uses a large left project icon and truncates the conversation name', () => {
    expect(list).toContain('WorkspaceBadge')
    expect(list).toContain('workspace.iconData')
    expect(list).toContain('size-12')
    expect(list).toContain('truncate')
    expect(list).not.toContain('break-words text-foreground')
  })

  it('puts archived entry on top with archive icon and opens a second-level list with back button', () => {
    const archivedIndex = list.indexOf("t('已归档')")
    const rowListIndex = list.indexOf('<MobileAnimatedList')
    expect(archivedIndex).toBeGreaterThan(-1)
    expect(rowListIndex).toBeGreaterThan(archivedIndex)
    expect(list).toContain('返回中央列表')
    expect(list).toContain('<Archive className="size-6" />')
    expect(list).not.toContain('archivedPreview')
    expect(list).not.toContain('-ml-2.5')
  })

  it('shows the project branch before falling back to the model name', () => {
    expect(list).toContain('useWorkspaceGitInfos')
    expect(list).toContain('gitLineOf')
    expect(list).not.toContain('gitLine: null')
  })

  it('removes running border glow, keeps Loader2 for reloading and uses three dots only for running', () => {
    expect(list).not.toContain('BorderBeam')
    expect(list).not.toContain('MobileRunningAvatarRing')
    expect(list).not.toContain('mobile-running-ring')
    expect(list).toContain('{reloading ? (')
    expect(list).toContain('<Loader2 className="size-3 animate-spin" />')
    expect(list).toContain(') : running ? (')
    expect(list).toContain('animate-typing-dot')
    expect(list).not.toContain('reloading || running')
    expect(list).toContain('z-20')
  })

  it('animates both active and archived lists through the extracted animated list', () => {
    expect(list.match(/<MobileAnimatedList/g)?.length).toBe(2)
    expect(list).not.toContain('visibleRows.map')
    expect(animatedList).toContain('reconcileMobileAnimatedEntries')
    expect(animatedList).toContain('translateY')
    expect(animatedList).toContain("exiting ? 'exit' : 'enter'")
    expect(animatedList).toContain('entries.length === 0 ? empty : null')
  })

  it('keeps project filter, bottom nav, and back-to-home shell wiring', () => {
    expect(homeBar).toContain('项目筛选')
    expect(homeBar).toContain('overflow-x-auto')
    expect(bottomNav).toContain("tr('首页')")
    expect(bottomNav).toContain("tr('设置')")
    expect(appBar).toContain('返回首页')
    expect(appBar).toContain('MobilePanelActionsMenu')
    expect(appBar).not.toContain('shell/layout/panel-view/PanelActionsMenu')
    expect(shell).toContain('<MobileConversationList')
    expect(shell).toContain('<MobileBottomNav')
  })

  it('removes the project-filter chevron while keeping click toggle and grid animation', () => {
    expect(homeBar).not.toContain('ChevronDown')
    expect(homeBar).toContain("aria-expanded={filterOpen}")
    expect(homeBar).toContain('onFilterOpenChange(!filterOpen)')
    expect(homeBar).toContain('grid-rows-[1fr]')
    expect(homeBar).toContain('grid-rows-[0fr]')
    expect(homeBar).toContain('transition-[grid-template-rows,opacity]')
  })

  it('lays out project filter options as circular icon above label', () => {
    expect(homeBar).toContain('flex-col items-center')
    expect(homeBar).toContain('size-12 shrink-0 items-center justify-center rounded-full')
    expect(homeBar).toContain('size-12 rounded-full text-base [&>img]:rounded-full')
    expect(homeBar).toContain("const PICKER_ITEM_ACTIVE = 'text-primary'")
    expect(homeBar).toContain('PICKER_ACTIVE_RING')
  })

  it('places sysmon, background tasks and keep-alive terminal badges left of home header new-chat button', () => {
    const rowStart = homeBar.indexOf('flex h-14 items-center gap-2 px-3')
    const newChatIdx = homeBar.indexOf("aria-label={tr('新对话')}")
    expect(rowStart).toBeGreaterThan(-1)
    expect(newChatIdx).toBeGreaterThan(rowStart)
    const leftCluster = homeBar.slice(rowStart, newChatIdx)
    expect(leftCluster).toContain('<SystemMonitorBadge')
    expect(leftCluster).toContain('<BackgroundTasksBadge')
    expect(leftCluster).toContain('<TerminalSessionsBadge')
    expect(leftCluster.indexOf('<SystemMonitorBadge')).toBeLessThan(
      leftCluster.indexOf('<BackgroundTasksBadge')
    )

    const statusStart = homeBar.indexOf('export function MobileHomeStatus')
    const statusSlice = homeBar.slice(statusStart)
    expect(statusSlice).not.toContain('SystemMonitorBadge')
    expect(statusSlice).not.toContain('BackgroundTasksBadge')
    expect(statusSlice).not.toContain('TerminalSessionsBadge')
    expect(statusSlice).toContain('<TransferBadge')
    expect(statusSlice).toContain('<TunnelBadge')
  })

  it('uses the same liquid glass button for creating a chat on the home header', () => {
    expect(homeBar).toContain('flex h-14 items-center gap-2 px-3')
    expect(homeBar).toContain("import { LiquidGlassButton } from '@fizz/ui/liquid-glass'")
    expect(homeBar).toContain('<LiquidGlassButton')
    expect(homeBar).toContain('tone="contrast"')
    expect(homeBar).toContain("aria-label={tr('新对话')}")
    expect(homeBar).toContain('size-10 shrink-0 items-center justify-center p-0 text-foreground')
    expect(homeBar).not.toContain('hover:text-primary')
    expect(list).toContain("'flex w-full items-start gap-3 rounded-none px-3 py-2.5")
  })

  it('pulls down at list top to expand and swipes up while expanded to collapse', () => {
    expect(filterGestures).toContain('PULL_OPEN_PX')
    expect(filterGestures).toContain('SWIPE_CLOSE_PX')
    expect(filterGestures).toContain('scroll.scrollTop > 0')
    expect(filterGestures).toContain("addEventListener('touchmove', onTouchMove, { passive: false })")
    expect(shell).toContain('useMobileFilterGestures')
    expect(shell).toContain('homeFilterScopeRef')
    expect(shell).toContain('homeListScrollRef')
    expect(shell).toContain('scrollRef={homeListScrollRef}')
    expect(list).toContain('ref={scrollRef}')
  })
})
