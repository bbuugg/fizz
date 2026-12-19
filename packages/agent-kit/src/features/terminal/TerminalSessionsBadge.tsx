/**
 * 状态栏的「保活终端」统一徽标：主机终端（SSH + 本机终端配置）与会话侧栏终端
 * 都是服务端保活的终端会话，收进同一颗徽标、同一张面板，按来源分组列出。
 *
 * ## 数据来源
 *
 * `terminalSessions` 是 state-ws 的全局快照域（`TerminalSessionSummary[]`，服务端推送）：
 * 每条只带 `{ id, kind, ownerId }`，新开 / 结束 / 跨端接入都会实时更新，不需要轮询。
 * 主机名、会话标题由前端用 `app.sshHosts` / `app.conversations` 解析，快照里不冗余名称。
 *
 * ## 接回
 *
 * 按 `kind` 分发到各自已有的入口（不新开路径）：
 * - `ssh` / `local`：SSH 主机 `openHostTab(host, { resumeId })`；本机终端
 *   `openLocalTerminalTab({ hostId, resumeId, ...配置 })`；
 * - `conversation`：`openConversation` + `openConversationTab` +
 *   `showSideTabOf(tabKey, terminalTabKey(id))` 跳到对应会话并展开那条终端。
 */
import { useState } from 'react'
import { SquareTerminal, X } from 'lucide-react'
import type { ConversationTerminal, TerminalSessionSummary } from '@fizz/contracts/agent-api'
import type { HostConfig, LocalHostConfig } from '@fizz/contracts/types'
import { Popover, PopoverContent, PopoverPanelHeader, PopoverTrigger } from '@fizz/ui/popover'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { STATUS_ITEM_CLASS } from '@fizz/agent-kit/shared/lib/status-bar'
import { useStateSnapshot } from '@fizz/agent-kit/shared/lib/state-ws'
import { openHostTab, openLocalTerminalTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { restoreTerminals, terminalTabKey } from '@fizz/agent-kit/shared/lib/panel-session'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { openConversationTab } from '@fizz/agent-kit/features/chat/conversation-tabs'

interface HostEntry {
  host: HostConfig
  id: string
}

interface ConversationEntry {
  conversationId: string
  title: string
  id: string
}

/**
 * 行内边距用负外边距抵消：文字左缘与分组标题（以及 SSH 监控弹窗的 Row）对齐在
 * 同一个 `p-3` 内容边界上，悬停高亮底色则往外多探出一点，不至于贴字。
 */
const ROW_CLASS =
  '-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs hover:bg-secondary'

/** 分组标题：与 `monitor-parts` 的 `Section` 同一套字号 / 颜色，两个弹窗看起来才是一家的 */
const GROUP_TITLE_CLASS = 'flex items-center gap-1 text-[0.6875rem] font-medium text-muted-foreground'

export function TerminalSessionsBadge({
  side = 'top',
  contentClassName
}: {
  /** 桌面底栏朝上展开；手机顶栏朝下展开 */
  side?: 'top' | 'bottom'
  /** 手机窄屏按视口收宽度 */
  contentClassName?: string
}) {
  const tr = useT()
  const { app, openConversation, showSideTabOf, patchPanelOf } = useAppContext()
  const live = useStateSnapshot<TerminalSessionSummary[]>('terminalSessions')
  const [open, setOpen] = useState(false)

  const hostEntries: HostEntry[] = []
  const conversationEntries: ConversationEntry[] = []
  for (const item of live ?? []) {
    if (item.kind === 'conversation') {
      const conversation = app.conversations.find((c) => c.id === item.ownerId)
      // 会话已删除 / 还没拉回来的索引项不展示（与原先会话终端徽标一致）
      if (!conversation) continue
      const title = conversation.title?.trim() ? conversationTitle(conversation.title) : tr('未命名会话')
      conversationEntries.push({ conversationId: item.ownerId, title, id: item.id })
    } else {
      const host = app.sshHosts.find((h) => h.id === item.ownerId)
      // 主机已删除 / 还没拉回来的索引项不展示（与原先主机终端徽标一致）
      if (!host) continue
      hostEntries.push({ host, id: item.id })
    }
  }
  const total = hostEntries.length + conversationEntries.length
  if (total === 0) return null

  const resumeHost = (host: HostConfig, id: string): void => {
    if (host.kind === 'local') {
      const local = host as LocalHostConfig
      openLocalTerminalTab({
        hostId: local.id,
        cwd: local.cwd ?? '',
        shellId: local.shellId ?? null,
        shellName: local.shellName,
        label: local.name,
        args: local.args,
        autoCommand: local.autoCommand,
        resumeId: id
      })
    } else {
      openHostTab(host, { resumeId: id })
    }
    setOpen(false)
  }

  const attachConversation = (entry: ConversationEntry): void => {
    const conversation = app.conversations.find((c) => c.id === entry.conversationId)
    openConversation(entry.conversationId, conversation?.workspaceId)
    const tabKey = openConversationTab(entry.conversationId)
    const attach = (tab?: ConversationTerminal): void => {
      // 本地关掉的标签可能已从面板现场移除，但服务端保活终端还在：按服务端元数据补回标签再聚焦，
      // 否则 `showSideTabOf` 指向一个不在 `terminals` 里的 key，界面看起来就是「打不开」。
      if (tab) patchPanelOf(tabKey, (base) => restoreTerminals(base, [tab]))
      showSideTabOf(tabKey, terminalTabKey(entry.id))
    }
    const api = app.api
    if (!api) {
      attach()
      setOpen(false)
      return
    }
    void api
      .listConversationTerminals(entry.conversationId)
      .then((tabs) => attach(tabs.find((tab) => tab.id === entry.id)))
      .catch(() => attach())
      .finally(() => setOpen(false))
  }

  const stopConversation = async (entry: ConversationEntry): Promise<void> => {
    try {
      await app.api?.closeConversationTerminal(entry.conversationId, entry.id, true)
    } catch (error) {
      console.warn('停止终端失败', error)
    }
  }

  const stopHost = async (id: string): Promise<void> => {
    try {
      await app.api?.closeHostTerminal(id)
    } catch (error) {
      console.warn('停止终端失败', error)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={tr('保活的终端：{count} 条', { count: total })}
          className={cn(STATUS_ITEM_CLASS, 'relative')}
        >
          <SquareTerminal aria-hidden="true" className="size-4 shrink-0" />
          {/* 数量叠在图标右上角：与后台任务徽标（`BackgroundTasksBadge`）同一套角标样式 */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-primary px-0.5 text-center text-[0.5625rem] leading-3.5 font-medium text-primary-foreground tabular-nums"
          >
            {total}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align="end"
        collisionPadding={8}
        className={cn('w-[23rem] overflow-hidden rounded-xl p-0 gap-0', contentClassName)}
        initialFocus={false}
      >
        {/* 内边距与 SSH 主机监控弹窗（`HostMonitorBadge`）一致：外层 `p-0` + 内层滚动容器
            `p-3`，滚动下放保证边缘流光钉在面板边缘不随内容滚走 */}
        <div className="no-scrollbar max-h-[min(480px,var(--available-height,480px))] overflow-y-auto overscroll-contain p-3">
          <div className="space-y-3">
            <PopoverPanelHeader
              icon={<SquareTerminal />}
              title={tr('保活的终端 {count} 条', { count: total })}
              className="p-0"
            />
            {hostEntries.length > 0 && (
              <div className="space-y-1">
                <div className={GROUP_TITLE_CLASS}>
                  {tr('主机终端 {count}', { count: hostEntries.length })}
                </div>
                <div className="space-y-0.5">
                  {hostEntries.map(({ host, id }) => (
                    <div key={id} className={ROW_CLASS}>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        onClick={() => resumeHost(host, id)}
                      >
                        <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate text-foreground">{host.name}</span>
                        {host.kind === 'local' && (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {tr('本机')}
                          </span>
                        )}
                        <span className="shrink-0 font-mono text-muted-foreground">{id.slice(-6)}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={tr('停止终端')}
                        title={tr('停止终端')}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-background/70 hover:text-foreground"
                        onClick={() => void stopHost(id)}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {conversationEntries.length > 0 && (
              <div className="space-y-1">
                <div className={GROUP_TITLE_CLASS}>
                  {tr('会话终端 {count}', { count: conversationEntries.length })}
                </div>
                <div className="space-y-0.5">
                  {conversationEntries.map((entry) => (
                    <div key={entry.id} className={ROW_CLASS}>
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        onClick={() => attachConversation(entry)}
                      >
                        <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate text-foreground">{entry.title}</span>
                        <span className="shrink-0 font-mono text-muted-foreground">
                          {entry.id.slice(-6)}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={tr('停止终端')}
                        title={tr('停止终端')}
                        className="shrink-0 rounded p-1 text-muted-foreground hover:bg-background/70 hover:text-foreground"
                        onClick={() => void stopConversation(entry)}
                      >
                        <X className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
