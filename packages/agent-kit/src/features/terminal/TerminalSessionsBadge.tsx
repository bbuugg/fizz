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
import { useEffect, useState } from 'react'
import { Check, Loader2, Pencil, Square, SquareTerminal, X } from 'lucide-react'
import { toast } from 'sonner'
import { Input } from '@fizz/ui/input'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import type { ConversationTerminal, TerminalSessionSummary, TerminalSessionList } from '@fizz/contracts/agent-api'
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
  const confirm = useConfirm()
  const api = app.api
  const [details, setDetails] = useState<TerminalSessionList | null>(null)
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [revision, refresh] = useState(0)
  useEffect(() => {
    if (!open || !api) {
      setDetails(null)
      setEditing(null)
      return
    }
    let ignore = false
    void api.terminalSessionDetails().then(result => {
      if (!ignore) setDetails(result)
    }).catch(() => { if (!ignore) setDetails(null) })
    return () => { ignore = true }
  }, [open, api, live, revision])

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

  const stop = async (id: string, title: string, conversationId?: string): Promise<void> => {
    if (busy) return
    setBusy(id)
    try {
      if (!await confirm({
        title: tr('停止「{name}」的终端 {id}？', { name: title, id: id.slice(-6) }),
        description: tr('所有设备都会断开。只想离开时，关闭标签即可。'),
        confirmLabel: tr('停止终端'), destructive: true
      })) return
      if (!api) throw new Error(tr('未连接服务端'))
      const result = conversationId
        ? await api.closeConversationTerminal(conversationId, id, true)
        : await api.closeHostTerminal(id)
      if (!result.closed) toast.error(tr('未能停止终端，可能已结束或不属于此会话'))
      else toast.success(tr('终端已停止'))
    } catch (error) {
      toast.error(tr('停止终端失败：{error}', { error: error instanceof Error ? error.message : String(error) }))
    } finally {
      setBusy(null)
    }
  }

  const rename = async (id: string, label: string) => {
    if (busy) return
    setBusy(id)
    try {
      if (!api) throw new Error(tr('未连接服务端'))
      await api.renameTerminalSession(id, label)
      setEditing(null)
      refresh(n => n + 1)
    } catch (error) {
      toast.error(tr('重命名失败：{error}', { error: error instanceof Error ? error.message : String(error) }))
    } finally {
      setBusy(null)
    }
  }

  const row = (id: string, title: string, attach: () => void, conversationId?: string) => {
    const detail = details?.sessions.find(s => s.id === id)
    const name = detail?.label ? `${detail.label} · ${title}` : title
    const subtitle = detail && [
      detail.shellId, detail.cwd && tr('启动目录：{path}', { path: detail.cwd }),
      tr('启动于 {time}', { time: new Date(detail.startedAt).toLocaleString() }),
      detail.clients ? tr('已连接 {count} 个客户端', { count: detail.clients }) : tr('后台保活')
    ].filter(Boolean).join(' · ')
    const action = 'shrink-0 rounded p-1 text-muted-foreground hover:bg-secondary disabled:opacity-50'
    if (editing?.id === id) return (
      <form key={id} className={ROW_CLASS} onSubmit={event => { event.preventDefault(); void rename(id, editing.label) }}>
        <Input variant="muted" autoFocus maxLength={64} aria-label={tr('终端名称')} placeholder={title}
          value={editing.label} onChange={e => setEditing({ id, label: e.target.value })} />
        <button type="submit" disabled={!!busy} className={action} aria-label={tr('保存')}><Check className="size-4" /></button>
        <button type="button" className={action} aria-label={tr('取消')} onClick={() => setEditing(null)}><X className="size-4" /></button>
      </form>
    )
    return (
      <div key={id} className={ROW_CLASS}>
        <button type="button" className="min-w-0 flex-1 text-left" onClick={attach} title={[name, subtitle].filter(Boolean).join('\n')}>
          <span className="flex items-center gap-2">
            <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-foreground">{name}</span>
            <span className="font-mono text-muted-foreground">{id.slice(-6)}</span>
          </span>
          {subtitle && <span className="mt-1 block break-all text-muted-foreground">{subtitle}</span>}
        </button>
        <button type="button" disabled={!!busy} className={action} aria-label={tr('终端名称')} title={tr('终端名称')}
          onClick={() => setEditing({ id, label: detail?.label ?? '' })}><Pencil className="size-3.5" /></button>
        <button type="button" disabled={!!busy} className={action} aria-label={tr('停止终端')} title={tr('停止终端')}
          onClick={() => void stop(id, name, conversationId)}>
          {busy === id ? <Loader2 className="size-3.5 animate-spin" /> : <Square className="size-3.5 fill-current" />}
        </button>
      </div>
    )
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
              title={details ? tr('保活终端 {used} / {limit}', { used: details.used, limit: details.limit }) : tr('保活的终端 {count} 条', { count: total })}
              className="p-0"
            />
            {details && details.used >= details.limit * 0.8 && (
              <p className="text-xs text-muted-foreground">{tr('保活名额即将用完，请停止不再使用的终端。')}</p>
            )}
            {hostEntries.length > 0 && (
              <div className="space-y-1">
                <div className={GROUP_TITLE_CLASS}>
                  {tr('主机终端 {count}', { count: hostEntries.length })}
                </div>
                <div className="space-y-0.5">
                  {hostEntries.map(({ host, id }) => row(id, host.kind === 'local' ? `${host.name} · ${tr('本机')}` : host.name, () => resumeHost(host, id)))}
                </div>
              </div>
            )}
            {conversationEntries.length > 0 && (
              <div className="space-y-1">
                <div className={GROUP_TITLE_CLASS}>
                  {tr('会话终端 {count}', { count: conversationEntries.length })}
                </div>
                <div className="space-y-0.5">
                  {conversationEntries.map(entry => row(entry.id, entry.title, () => attachConversation(entry), entry.conversationId))}
                </div>
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
