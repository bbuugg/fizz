/** 防回归：侧栏窗口化后保留改名、归档；手机版长按必须走底部抽屉。源码约束不代替浏览器布局验收。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./AgentSidebar.tsx', import.meta.url), 'utf8')
const filter = readFileSync(new URL('./SidebarProjectFilter.tsx', import.meta.url), 'utf8')
const badge = readFileSync(new URL('./WorkspaceBadge.tsx', import.meta.url), 'utf8')
const details = readFileSync(new URL('./ConversationHoverCard.tsx', import.meta.url), 'utf8')
const mobileList = readFileSync(new URL('../../../../../apps/mobile/src/app/layout/MobileConversationList.tsx', import.meta.url), 'utf8')
const restore = source.slice(source.indexOf('aria-label={t("取消归档")}'), source.indexOf('<ArchiveRestore className='))
const archive = source.slice(source.indexOf('aria-label={t("归档会话")}'), source.indexOf('<Archive className=', source.indexOf('aria-label={t("归档会话")}')))
const menu = source.slice(source.indexOf('<ContextMenuContent'), source.indexOf('</ContextMenuContent>'))
const toolbar = source.slice(source.indexOf('const conversationGroup ='), source.indexOf('const archivedGroup ='))

describe('sidebar touch layout contracts', () => {
  it('keeps regular and archived title slots the same height while renaming', () => {
    const inputs = [...source.matchAll(/<Input\b[^>]*value=\{renameTitle\}[\s\S]*?className="([^"]+)"/g)]
    const titles = [...source.matchAll(/<span data-name-text className="([^"]+)"/g)]
    expect(inputs).toHaveLength(2)
    expect(titles).toHaveLength(2)
    for (const [, classes] of inputs) {
      expect(classes.split(' ')).toContain('h-5')
      expect(classes.split(' ')).toContain('py-0')
      // 20px 外高扣掉上下边框后，文字行高也必须放得下。
      expect(classes.split(' ')).toContain('leading-none')
    }
    for (const [, classes] of titles) {
      expect(classes.split(' ')).toContain('h-5')
      expect(classes.split(' ')).toContain('leading-5')
    }
  })

  it('reuses the unseen red dot with a generic accessible description for any completed conversation', () => {
    expect(source).toContain('conversation.unseen && (')
    const dot = source.slice(source.indexOf('conversation.unseen && ('), source.indexOf('conversation.unseen && (') + 420)
    expect(dot).toContain('bg-destructive')
    expect(dot).toContain('aria-label={t("未查看")}')
    expect(dot).toContain('title={t("有未查看的内容")}')
  })

  it('anchors the shared unread dot only to the project icon in regular, archived and deleted-project rows', () => {
    const icon = source.match(/const projectIcon = \([\s\S]*?\n    \);/)?.[0] ?? ''
    expect(icon).toContain('data-slot="conversation-project-icon"')
    expect(icon).toContain('className="relative inline-flex shrink-0"')
    expect(icon).toContain('<WorkspaceBadge name={workspace.name} iconData={workspace.iconData} />')
    expect(icon).toContain('<Folder className="size-3" />')
    expect(icon).toContain('conversation.unseen && (')
    expect(icon).toContain('-right-0.5 -top-0.5')
    expect(icon).toContain('aria-label={t("未查看")}')
    expect(icon).not.toContain('{projectLabel}')
    expect(icon).not.toContain('overflow-hidden')
    expect(source.match(/\{projectIcon\}/g)).toHaveLength(3)
    expect(source.match(/conversation\.unseen && \(/g)).toHaveLength(1)
    const status = source.slice(source.indexOf('<ConversationRowIcon'), source.indexOf('</HoverRevealRow>'))
    expect(status).not.toContain('conversation.unseen')
  })

  it('uses scalable units for metadata rather than fixed pixel text', () => {
    for (const component of [source, badge, details]) {
      expect(component).not.toMatch(/text-\[\d+(?:\.\d+)?px\]/)
    }
    expect(source).toContain('text-[0.6875rem]')
    expect(badge).toContain('text-[0.5625rem]')
  })

  it('shows the activity wave in the timestamp slot and restores the row icon while running', () => {
    const row = source.slice(source.indexOf('const renderConversationRow'), source.indexOf('const conversationGroup ='))
    expect(row).toContain('{running ? (')
    expect(row).toContain('<ConversationActivityWave />')
    expect(row).toContain('showRunningIndicator={false}')
  })

  it('hides inline archive actions on touch without reserving oversized trailing space', () => {
    for (const action of [archive, restore]) {
      expect(action).toContain('[@media(hover:none)]:hidden')
      expect(action).toContain('focus-visible:ring-2')
    }
    expect(source).not.toContain('[@media(hover:none)]:pr-16')
    expect(source).not.toContain('[@media(hover:none)]:size-11')
    expect(source).not.toContain('min-h-[44px]')
    expect(source.match(/\[@media\(hover:hover\)\]:group-hover\/row:opacity-0/g)).toHaveLength(2)
    // 键盘焦点只认 `:focus-visible`：Windows 上鼠标点行内按钮也会给按钮焦点，
    // 用 `focus-within` 会把图标 / 时间一直藏着（见 AgentSidebar 里那条注释）
    expect(source.match(/\[@media\(hover:hover\)\]:group-has-\[:focus-visible\]\/row:opacity-0/g)).toHaveLength(2)
    expect(source).not.toContain('group-focus-within/row:opacity-0')
    expect(source).not.toContain('[@media(hover:none)]:opacity-0')
  })

  it('offers archive and restore directly through the existing long-press menu', () => {
    expect(source).toContain('<ContextMenuTrigger asChild>')
    expect(menu).toContain('app.archiveConversation(conversation.id, !archived)')
    expect(menu).toContain('archived ? t("取消归档") : t("归档会话")')
    expect(source).not.toContain('pendingArchiveId')
    expect(source).not.toContain('confirmingArchive')
    expect(archive).toContain('app.archiveConversation(conversation.id, true)')
  })

  it('lets the mobile shell use its own bottom-drawer list without changing desktop context menus', () => {
    expect(mobileList).not.toContain('AgentSidebar')
    expect(mobileList).toContain('ActionDrawerTrigger')
    expect(mobileList).toContain('title={conversationTitle(conversation.title)}')
    expect(source).toContain('conversationMenu = "context"')
    expect(source).toContain('conversationMenu === "drawer" ? ActionDrawer : DesktopContextMenu')
    expect(source).toContain('title={conversationTitle(conversation.title)}')
  })

  it('keeps the search toolbar compact without losing its gap above the list', () => {
    expect(toolbar).toContain('mb-1')
    expect(toolbar).toContain('size="xs"')
    expect(toolbar).toContain('[@media(hover:none)]:size-8')
    expect(toolbar).not.toContain(':h-11')
    expect(toolbar).not.toContain(':py-1')
    expect(filter).toContain('[@media(hover:none)]:size-8')
    expect(filter).not.toContain('min-w-[44px]')
  })

  it('windows both lists instead of measuring every row during pin / archive reorder', () => {
    expect(source).toContain('<VirtualList items={visibleConversations}')
    expect(source).toContain('<VirtualList items={archivedConversations}')
    expect(source).not.toContain('layout={')
    // 归档 / 取消归档 / 置顶的滑动动画只在已挂载的行上跑（VirtualList 里按下标差算位移），
    // 搜索输入中关掉逐字符抖动
    expect(source.match(/animateReorder=\{!searchQuery\.trim\(\)\}/g)).toHaveLength(2)
  })

  /**
   * 防回归：行里的分支名不能只在「面板里切分支」时才更新。
   *
   * agent 干完活（可能刚 checkout / 建了分支）与回到前台（在终端里切的）都要让那一格失效，
   * 否则用户要刷新整页才看到新分支。
   */
  it('invalidates branch facts after a finished turn and when the window comes back', () => {
    expect(source).toContain('"conversation:finished"')
    expect(source).toContain('refreshGitFacts(workspaceId)')
    expect(source).toContain('addEventListener("focus", wake)')
    expect(source).toContain('addEventListener("visibilitychange", wake)')
  })

  it('limits archived row layout measurement to membership and order changes, not resize frames', () => {
    expect(source).not.toContain('layoutDependency=')
    expect(source).toContain('estimatedHeight={34} enabled={archivedOpen}')
  })

  it('avoids animated row heights while preserving archive group resize and toggle behavior', () => {
    expect(source).not.toContain('rowEnterReady')
    expect(source).not.toContain('height: "auto"')
    expect(source).toContain('height={archivedHeight}')
    expect(source).toContain('resizeSelf={setArchivedHeight}')
    expect(source).toContain('onToggle={() => setArchivedOpen((open) => !open)}')
  })

  it('shows used ACP agents as a stacked strip at the row bottom-right instead of scanning message history', () => {
    const row = source.slice(source.indexOf('const renderConversationRow'), source.indexOf('const conversationGroup ='))
    expect(row).toContain('conversation.acpAgentsUsed')
    expect(row).not.toContain('.messages')
    expect(row).toContain('showAcpIdentity={!showAcpAgentStack}')
    expect(row).toContain('<ConversationAcpAgentStack')
    // 只有 ≥2 个用过的外部 agent 才换成层叠条，单个仍走原来的身份图标槽
    expect(row).toContain('const showAcpAgentStack = acpAgentsShown.length > 1')
    // 置顶 / 归档挪到时间位：时间格里叠着两颗按钮，不把标题 / 分支名挤短
    const timeSlotStart = row.indexOf('relative ml-auto flex h-4 min-w-8')
    const bottomStart = row.indexOf('第三行**恒占 20px**')
    expect(timeSlotStart).toBeGreaterThan(-1)
    expect(bottomStart).toBeGreaterThan(timeSlotStart)
    const timeSlot = row.slice(timeSlotStart, bottomStart)
    expect(timeSlot).toContain('aria-label={t("归档会话")}')
    expect(timeSlot).toContain('aria-label={conversation.pinnedAt ? t("取消置顶") : t("置顶")}')
    expect(timeSlot).toContain('conversation.pinnedAt && "pr-5"')
    // 第三行右下角只留类型 / 状态图标与 ACP 层叠条，归档钮不再覆盖图标槽
    const bottom = row.slice(bottomStart)
    expect(bottom).toContain('<ConversationRowIcon')
    expect(bottom).toContain('<ConversationAcpAgentStack')
    expect(bottom).not.toContain('aria-label={t("归档会话")}')
  })
})
