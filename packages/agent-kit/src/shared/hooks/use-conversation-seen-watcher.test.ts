/** 防回归：手机壳的遮挡 / 单面板状态必须接到已读 watcher，不能仅判断 document 前台就清掉红点。源码接线检查不代替真机验收。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const watcher = readFileSync(new URL('./use-conversation-seen-watcher.ts', import.meta.url), 'utf8')
const notify = readFileSync(new URL('./use-notify-watcher.ts', import.meta.url), 'utf8')
const mobileShell = readFileSync(new URL('../../../../../apps/mobile/src/app/app-shell.tsx', import.meta.url), 'utf8')
const sharedShell = readFileSync(new URL('../../shell/app-shell.tsx', import.meta.url), 'utf8')

describe('conversation seen visibility wiring', () => {
  it('手机外壳显式排除首页、设置和命令面板，并只认焦点组', () => {
    expect(mobileShell).toMatch(
      /contentVisible:\s*(?=[^\n]*mobileScreen === "content")(?=[^\n]*!settingsDetailOpen)(?=[^\n]*!paletteOpen)[^\n]*/
    )
    expect(mobileShell).toContain('singlePane: true')
    expect(mobileShell).not.toContain('useNotifyWatcher()')
  })

  it('共享外壳只在窄屏排除抽屉，不误伤桌面内容', () => {
    expect(sharedShell).toContain('contentVisible: !paletteOpen && !(isMobile && mobileSidebarOpen)')
    expect(sharedShell).not.toContain('useNotifyWatcher()')
  })

  it('可见性传到最终确认条件且变化会更新监听，通知订阅不被遮挡条件停用', () => {
    expect(notify).toContain('useConversationSeenWatcher(view)')
    expect(notify).toContain('subscribeServerEvent((event) =>')
    expect(watcher).toContain('conversationTabsInView(panels, singlePane)')
    expect(watcher).toContain('contentVisible: contentVisible && !conversationSeenBlockers.getSnapshot()')
    expect(watcher).toContain('[unread, contentVisible, dialogObscured]')
    expect(watcher).toContain('useSyncExternalStore(conversationSeenBlockers.subscribe')
  })

  it('项目设置在布局阶段登记遮挡，关闭时释放，三端共用 watcher', () => {
    const dialog = readFileSync(new URL('../../features/projects/WorkspaceSettingsDialog.tsx', import.meta.url), 'utf8')
    const blocker = readFileSync(new URL('./use-conversation-seen-blocker.ts', import.meta.url), 'utf8')
    expect(dialog).toContain('useConversationSeenBlocker(props.workspace !== null)')
    expect(blocker).toContain('useLayoutEffect(() => blocked ? conversationSeenBlockers.acquire() : undefined, [blocked])')
  })

  it('收到新轮次清单时不能因已有旧 slice 而跳过正文恢复', () => {
    const source = readFileSync(new URL('./useAgentApp.ts', import.meta.url), 'utf8')
    expect(source).toContain('isConversationRunLoaded(unseenRunId, existing)')
    expect(source).toContain('[conversationId, running, requestId, locallyRunning, unseenRunId]')
    expect(source).not.toContain('if (!running && existing) return;')
  })
})
