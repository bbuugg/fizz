"use client";

/**
 * 手机首页专用会话列表。
 *
 * 不复用桌面侧栏：手机是单栏列表，每行左侧大号圆形项目图标，右侧标题等可换行；
 * 顶部「已归档」入口点进去是二级归档列表，顶部返回中央列表。
 */
import { useMemo, useState, type Ref } from 'react'
import { toast } from 'sonner'
import {
  Archive,
  ArchiveRestore,
  Bot,
  ChevronRight,
  Cpu,
  Folder,
  GitBranch,
  Loader2,
  MessageCircle,
  MessageCircleQuestion,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  RotateCw,
  Search,
  ShieldQuestion,
  SlidersHorizontal,
  Trash2
} from 'lucide-react'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { ConversationSummary } from '@fizz/workspace'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { relativeTime } from '@fizz/agent-kit/shared/lib/relative-time'
import {
  archivedSidebarConversations,
  visibleSidebarConversations
} from '@fizz/agent-kit/features/chat/sidebar-conversations'
import { WorkspaceBadge } from '@fizz/agent-kit/features/chat/WorkspaceBadge'
import { conversationMenuState, reloadMenuSession } from '@fizz/agent-kit/features/chat/conversation-menu'
import { recoveryStatusText } from '@fizz/agent-kit/shared/lib/stores/slices/conversation'
import { conversationRowMeta } from '@fizz/agent-kit/features/chat/conversation-row-meta'
import { gitLineOf } from '@fizz/agent-kit/features/chat/workspace-git-line'
import { DeleteConversationDialog } from '@fizz/agent-kit/features/chat/DeleteConversationDialog'
import { ForkDialog } from '@fizz/agent-kit/features/chat/ForkDialog'
import { WorkspaceSettingsDialog } from '@fizz/agent-kit/features/projects/WorkspaceSettingsDialog'
import {
  useRecoveringConversations,
  useRunningConversations
} from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  getActivity,
  useActivities
} from '@fizz/agent-kit/shared/lib/conversation-activity'

import { usePrefersReducedMotion } from '@fizz/agent-kit/shared/hooks/usePrefersReducedMotion'

import { Input } from '@fizz/ui/input'
import {
  ActionDrawer,
  ActionDrawerContent,
  ActionDrawerItem,
  ActionDrawerTrigger
} from '@fizz/ui/action-drawer'
import { MobileAnimatedList } from '@/app/layout/MobileAnimatedList'
import { MobileSwipeArchive } from '@/app/layout/MobileSwipeArchive'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { MobileSubpageHeader } from '@/app/layout/MobileSubpageHeader'
import { useWorkspaceGitInfos } from '@/app/layout/use-workspace-git-infos'

const ROW_CLASS =
  'flex w-full items-start gap-3 rounded-none px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

function ProjectAvatar({
  workspace,
  waiting,
  reloading,
  running,
  unseen
}: {
  workspace?: AgentWorkspace
  waiting: ReturnType<typeof getActivity>['waiting']
  reloading: boolean
  running: boolean
  unseen?: boolean
}) {
  const tr = useT()
  const avatar = (
    <span
      className={cn(
        'relative flex size-12 items-center justify-center rounded-full',
        workspace ? 'bg-transparent' : 'bg-secondary text-muted-foreground'
      )}
    >
      {workspace ? (
        <WorkspaceBadge
          name={workspace.name}
          iconData={workspace.iconData}
          className="size-12 rounded-full text-base [&>img]:rounded-full"
        />
      ) : (
        <Folder className="size-6" />
      )}
    </span>
  )
  return (
    <span className="relative flex size-12 shrink-0 items-center justify-center overflow-visible">
      {avatar}
      {reloading ? (
        <span className="absolute -right-0.5 -bottom-0.5 z-20 flex size-5 items-center justify-center rounded-full border-2 border-background bg-background text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
        </span>
      ) : running ? (
        <span className="absolute -right-0.5 -bottom-0.5 z-20 flex size-5 items-center justify-center gap-[1.5px] rounded-full border-2 border-background bg-background text-primary">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              aria-hidden
              className="size-[3px] rounded-full bg-current animate-typing-dot"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </span>
      ) : waiting ? (
        <span className="absolute -right-0.5 -bottom-0.5 z-20 flex size-5 items-center justify-center rounded-full border-2 border-background bg-background text-amber-500">
          {waiting.kind === 'confirm' ? (
            <ShieldQuestion className="size-3" />
          ) : (
            <MessageCircleQuestion className="size-3" />
          )}
        </span>
      ) : null}
      {unseen && (
        <span
          aria-label={tr('未查看')}
          role="img"
          className="absolute -top-0.5 -right-0.5 z-20 size-2.5 rounded-full border-2 border-background bg-destructive"
        />
      )}
    </span>
  )
}

export interface MobileConversationListProps {
  /** `active` = 首页中央列表；`archived` = 已归档页面内容（挂在通用页面栈里） */
  variant?: 'active' | 'archived'
  /** 落到空态对话页（初始页）—— 添加项目 / 新对话 */
  onOpenChatView: () => void
  /** 项目设置创建 / 导入工作区后的落点。 */
  onWorkspaceCreated: (workspaceId: string) => void
  projectFilter: string | null
  onProjectFilterChange: (workspaceId: string | null) => void
  /** 中央列表点击「已归档」：由外壳压入归档页面 */
  onOpenArchive?: () => void
  /** 归档页左上角返回 */
  onBack?: () => void
  /** 首页列表滚动容器：外壳的手势用它判断是否已经滚到顶部 */
  scrollRef?: Ref<HTMLDivElement>
}

export function MobileConversationList({
  variant = 'active',
  onOpenChatView,
  onWorkspaceCreated,
  projectFilter,
  onProjectFilterChange,
  onOpenArchive,
  onBack,
  scrollRef
}: MobileConversationListProps) {
  const isArchived = variant === 'archived'
  const { app, openConversation, deleteConversation } = useAppContext()
  const t = useT()
  useActivities()
  const runningConversations = useRunningConversations()
  const recoveringConversations = useRecoveringConversations()
  const reducedMotion = usePrefersReducedMotion()

  const [searchQuery, setSearchQuery] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameTitle, setRenameTitle] = useState('')
  const [pendingDelete, setPendingDelete] = useState<ConversationSummary | null>(null)
  const [forkTarget, setForkTarget] = useState<ConversationSummary | null>(null)
  const [workspaceSettingsId, setWorkspaceSettingsId] = useState<string | null>(null)

  const gitInfos = useWorkspaceGitInfos(app)
  const workspaceById = useMemo(
    () => new Map(app.workspaces.map((workspace) => [workspace.id, workspace])),
    [app.workspaces]
  )
  const activeFilter =
    projectFilter && workspaceById.has(projectFilter) ? projectFilter : null

  const activeConversations = useMemo(
    () =>
      visibleSidebarConversations({
        conversations: app.conversations,
        workspaces: app.workspaces,
        filterWorkspaceId: activeFilter,
        query: searchQuery
      }),
    [app.conversations, app.workspaces, activeFilter, searchQuery]
  )
  const archivedConversations = useMemo(
    () =>
      archivedSidebarConversations({
        conversations: app.conversations,
        workspaces: app.workspaces,
        filterWorkspaceId: activeFilter,
        query: ''
      }),
    [app.conversations, app.workspaces, activeFilter]
  )

  const startNewConversation = (workspaceId: string | null): void => {
    app.selectWorkspace(workspaceId, false)
    app.openConversation(null)
    onOpenChatView()
  }

  const renderRow = (conversation: ConversationSummary, archived: boolean, exiting = false) => {
    const workspace = workspaceById.get(conversation.workspaceId)
    const active = conversation.id === app.activeConversationId
    const renaming = renamingId === conversation.id
    const activity = getActivity(conversation.id)
    const waiting = activity.waiting
    const running =
      !waiting && (activity.running || !!runningConversations[conversation.id])
    const recoveryPhase = recoveringConversations[conversation.id]
    const reloading = !!recoveryPhase
    const menu = conversationMenuState({ backend: conversation.backend, running, waiting: !!waiting, reloading })
    const rowMeta = conversationRowMeta({
      conversation,
      models: app.models,
      acpAgents: app.acpAgents,
      gitLine: gitLineOf(workspace, gitInfos.get(workspace?.id ?? ''), t),
      t
    })
    const MetaIcon = rowMeta.kind === 'git' ? GitBranch : rowMeta.kind === 'model' ? Cpu : Bot

    const openRow = (): void => {
      if (renaming) return
      openConversation(conversation.id, workspace?.id)
    }

    const row = (
      <div
        role="button"
        tabIndex={0}
        onClick={openRow}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openRow()
          }
        }}
        className={cn(
          ROW_CLASS,
          active ? 'bg-primary-soft' : 'hover:bg-foreground/5 active:bg-primary-soft'
        )}
      >
        <ProjectAvatar
          workspace={workspace}
          waiting={waiting}
          reloading={reloading}
          running={running}
          unseen={conversation.unseen}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-start gap-2">
            {renaming ? (
              <Input
                autoFocus
                value={renameTitle}
                onChange={(event) => setRenameTitle(event.target.value)}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    void app.renameConversation(conversation.id, renameTitle)
                    setRenamingId(null)
                  } else if (event.key === 'Escape') {
                    setRenamingId(null)
                  }
                }}
                onBlur={() => setRenamingId(null)}
                className="h-7 min-w-0 flex-1 text-sm"
              />
            ) : (
              <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-medium leading-snug text-foreground">
                {conversationTitle(conversation.title)}
              </span>
            )}
            <span className="shrink-0 pt-0.5 text-[0.6875rem] tabular-nums text-muted-foreground">
              {relativeTime(conversation.updatedAt, Date.now(), t)}
            </span>
          </div>

          <div className="flex min-w-0 flex-nowrap items-center gap-x-2 overflow-hidden text-xs leading-5 whitespace-nowrap text-muted-foreground">
            {workspace ? (
              <button
                type="button"
                title={t('只看这个项目')}
                onClick={(event) => {
                  event.stopPropagation()
                  onProjectFilterChange(activeFilter === workspace.id ? null : workspace.id)
                }}
                className="flex min-w-0 items-center gap-1.5 rounded px-0.5 text-left transition-colors hover:text-foreground"
              >
                <WorkspaceBadge name={workspace.name} iconData={workspace.iconData} />
                <span className="min-w-0 truncate">{workspace.name}</span>
              </button>
            ) : (
              <span className="min-w-0 truncate">{t('（已删除的项目）')}</span>
            )}
            <span className="inline-flex min-w-0 items-center gap-1" title={rowMeta.text}>
              <MetaIcon aria-hidden className="size-3.5 shrink-0" />
              <span className={cn('min-w-0 truncate', rowMeta.mono && 'font-mono')}>
                {rowMeta.text}
              </span>
            </span>
            {conversation.pinnedAt ? (
              <Pin aria-hidden className="size-3.5 shrink-0 fill-current text-primary" />
            ) : null}
          </div>

          {waiting && (
            <div className="flex min-w-0 items-center gap-1 text-xs leading-5 break-words text-amber-500">
              <span className="min-w-0 break-words">
                {waiting.kind === 'confirm'
                  ? t('等待确认：{label}', { label: waiting.label })
                  : t('等待回答：{label}', { label: waiting.label })}
              </span>
            </div>
          )}
        </div>
      </div>
    )

    return (
      <ActionDrawer
        key={conversation.id}
        title={conversationTitle(conversation.title)}
        cancelLabel={t('取消')}
      >
        {archived ? (
          <ActionDrawerTrigger asChild>{row}</ActionDrawerTrigger>
        ) : (
          <MobileSwipeArchive
            label={t('归档会话')}
            disabled={renaming || exiting}
            reducedMotion={reducedMotion}
            onArchive={async () => {
              await app.archiveConversation(conversation.id, true)
              const succeeded = !!useAgentStore.getState().conversations.find((item) => item.id === conversation.id)?.archivedAt
              if (succeeded) {
                toast.success(t('已归档'), {
                  description: conversationTitle(conversation.title),
                  action: {
                    label: t('撤销'),
                    onClick: () => { void app.archiveConversation(conversation.id, false) }
                  }
                })
              }
              return succeeded
            }}
          >
            <ActionDrawerTrigger asChild>{row}</ActionDrawerTrigger>
          </MobileSwipeArchive>
        )}
        <ActionDrawerContent>
          {workspace && (
            <ActionDrawerItem
              onSelect={() => {
                setRenamingId(null)
                startNewConversation(workspace.id)
              }}
            >
              <MessageSquarePlus className="size-4" />
              {t('新建会话')}
            </ActionDrawerItem>
          )}
          {!archived && (
            <ActionDrawerItem
              onSelect={() => {
                setRenamingId(null)
                void app.pinConversation(conversation.id, !conversation.pinnedAt)
              }}
            >
              {conversation.pinnedAt ? (
                <PinOff className="size-4" />
              ) : (
                <Pin className="size-4" />
              )}
              {conversation.pinnedAt ? t('取消置顶') : t('置顶')}
            </ActionDrawerItem>
          )}
          <ActionDrawerItem
            onSelect={() => {
              setRenamingId(null)
              void app.archiveConversation(conversation.id, !archived)
            }}
          >
            {archived ? <ArchiveRestore className="size-4" /> : <Archive className="size-4" />}
            {archived ? t('取消归档') : t('归档会话')}
          </ActionDrawerItem>
          <ActionDrawerItem
            onSelect={() => {
              setRenamingId(conversation.id)
              setRenameTitle(conversation.title)
            }}
          >
            <Pencil className="size-4" />
            {t('重命名会话')}
          </ActionDrawerItem>
          {workspace && (
            <ActionDrawerItem onSelect={() => setWorkspaceSettingsId(workspace.id)}>
              <SlidersHorizontal className="size-4" />
              {t('项目设置')}
            </ActionDrawerItem>
          )}
          {menu.showReload && (
            <ActionDrawerItem
              disabled={menu.busy}
              aria-busy={reloading}
              title={t('重新连接 Agent 并同步聊天记录，保留原会话和上下文')}
              onSelect={() => void reloadMenuSession(conversation.id, app.reloadAcpSession, t)}
            >
              {reloading ? <Loader2 className="size-4 animate-spin" /> : <RotateCw className="size-4" />}
              {reloading ? t(recoveryStatusText(recoveryPhase)) : t('重新加载会话')}
            </ActionDrawerItem>
          )}
          <ActionDrawerItem disabled={menu.busy} onSelect={() => setForkTarget(conversation)}>
            <GitBranch className="size-4" />
            {t('从此签出')}
          </ActionDrawerItem>
          <ActionDrawerItem
            variant="destructive"
            onSelect={() => {
              setRenamingId(null)
              setPendingDelete(conversation)
            }}
          >
            <Trash2 className="size-4" />
            {t('删除会话')}
          </ActionDrawerItem>
        </ActionDrawerContent>
      </ActionDrawer>
    )
  }

  const visibleRows = isArchived ? archivedConversations : activeConversations

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-background">
      {isArchived ? (
        <>
          <MobileSubpageHeader
            title={t('已归档')}
            backLabel={t('返回中央列表')}
            onBack={() => onBack?.()}
            right={
              <span className="shrink-0 px-3 text-xs text-muted-foreground">
                {t('{count} 个会话', { count: archivedConversations.length })}
              </span>
            }
          />
          <div
            className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
            style={{ paddingBottom: 'var(--safe-area-inset-bottom, 0px)' }}
          >
            <div className="flex flex-col pb-2">
              {!app.conversationsLoaded && !app.error ? (
                <div className="flex flex-col gap-2 px-2 py-3">
                  {[0, 1, 2, 3].map((index) => (
                    <div key={index} className="flex items-center gap-3 py-1.5">
                      <span className="size-12 shrink-0 animate-pulse rounded-full bg-muted" />
                      <span className="flex min-w-0 flex-1 flex-col gap-2">
                        <span className="h-4 w-2/3 animate-pulse rounded bg-muted" />
                        <span className="h-3 w-1/2 animate-pulse rounded bg-muted" />
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <MobileAnimatedList
                  items={visibleRows}
                  getKey={(conversation) => conversation.id}
                  renderItem={(conversation) => renderRow(conversation, true)}
                  reducedMotion={reducedMotion}
                  empty={
                    <div className="px-4 py-8 text-center text-xs leading-5 text-muted-foreground">
                      {t('暂无已归档会话')}
                    </div>
                  }
                />
              )}
            </div>
          </div>
        </>
      ) : (
        <div
          className="mobile-home-list min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
          ref={scrollRef}
        >
          <div className="px-3 pt-1 pb-2">
            <div className="relative w-full">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={t('搜索会话')}
                aria-label={t('搜索会话')}
                className="h-8 w-full rounded-full bg-secondary/40 pr-3 pl-8 text-sm outline-none transition-colors placeholder:text-muted-foreground"
              />
            </div>
          </div>
          <div className="flex flex-col pb-2">
            <button
              type="button"
              onClick={() => {
                setSearchQuery('')
                onOpenArchive?.()
              }}
              className={cn(ROW_CLASS, 'mb-0.5 hover:bg-foreground/5 active:bg-primary-soft')}
            >
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground">
                <Archive className="size-6" />
              </span>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-[0.9375rem] leading-snug font-medium text-foreground">
                    {t('已归档')}
                  </span>
                  <span className="truncate text-xs leading-5 text-muted-foreground">
                    {archivedConversations.length > 0
                      ? t('{count} 个会话', { count: archivedConversations.length })
                      : t('暂无已归档会话')}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-5 shrink-0 text-muted-foreground"
                />
              </span>
            </button>

            {!app.conversationsLoaded && !app.error ? (
              <div className="flex flex-col gap-2 px-2 py-3">
                {[0, 1, 2, 3].map((index) => (
                  <div key={index} className="flex items-center gap-3 py-1.5">
                    <span className="size-12 shrink-0 animate-pulse rounded-full bg-muted" />
                    <span className="flex min-w-0 flex-1 flex-col gap-2">
                      <span className="h-4 w-2/3 animate-pulse rounded bg-muted" />
                      <span className="h-3 w-1/2 animate-pulse rounded bg-muted" />
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <MobileAnimatedList
                items={visibleRows}
                getKey={(conversation) => conversation.id}
                renderItem={(conversation, { exiting }) => renderRow(conversation, false, exiting)}
                reducedMotion={reducedMotion}
                empty={
                  <div className="px-4 py-8 text-center text-xs leading-5 text-muted-foreground">
                    {activeFilter && archivedConversations.length === 0 && activeConversations.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => onProjectFilterChange(null)}
                        className="rounded-full border border-border px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-accent"
                      >
                        {t('显示全部会话')}
                      </button>
                    ) : activeFilter || searchQuery.trim() ? (
                      t('没有匹配的会话')
                    ) : (
                      t('还没有会话')
                    )}
                  </div>
                }
              />
            )}
          </div>
        </div>
      )}

      <DeleteConversationDialog
        app={app}
        conversation={pendingDelete}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async (conversation) => {
          const ok = await deleteConversation(conversation.id)
          if (ok) setPendingDelete(null)
          return ok
        }}
      />
      <ForkDialog
        app={app}
        conversationId={forkTarget?.id}
        open={forkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setForkTarget(null)
        }}
      />
      <WorkspaceSettingsDialog
        app={app}
        workspace={
          workspaceSettingsId ? workspaceById.get(workspaceSettingsId) ?? null : null
        }
        onOpenChange={(open) => {
          if (!open) setWorkspaceSettingsId(null)
        }}
        onWorkspaceCreated={(workspace: AgentWorkspace) => onWorkspaceCreated(workspace.id)}
        onImported={(ids, workspaceId) => {
          const last = ids[ids.length - 1]
          if (last) openConversation(last, workspaceId)
        }}
      />
    </div>
  )
}
