/**
 * 手机首页顶栏：左侧项目筛选 + 点击后展开的横向项目列表（可添加项目），
 * 右侧放新建对话按钮（无背景，与项目筛选左右分布）；系统监控徽标保留在右侧。
 */
import { useMemo, useState } from 'react'
import { Folder, MessageSquarePlus, Plus } from 'lucide-react'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { LiquidGlassButton } from '@fizz/ui/liquid-glass'
import { groupWorktreesByParent } from '@fizz/agent-kit/features/chat/sidebar-conversations'
import { WorkspaceBadge } from '@fizz/agent-kit/features/chat/WorkspaceBadge'
import { SystemMonitorBadge } from '@fizz/agent-kit/shared/components/SystemMonitorBadge'
import { BackgroundTasksBadge } from '@fizz/agent-kit/shared/components/BackgroundTasksBadge'
import { TransferBadge } from '@fizz/agent-kit/shared/components/TransferBadge'
import { TunnelBadge } from '@fizz/agent-kit/features/tunnels/TunnelBadge'
import { TerminalSessionsBadge } from '@fizz/agent-kit/features/terminal/TerminalSessionsBadge'
import { ActionDrawer, ActionDrawerContent, ActionDrawerItem } from '@fizz/ui/action-drawer'
import type { WorkspaceAddActions } from '@fizz/agent-kit/features/chat/workspace-add-actions'

const PICKER_ITEM_CLASS =
  'flex w-[4.5rem] shrink-0 flex-col items-center gap-1.5 rounded-2xl px-1 pt-1.5 pb-1 text-center text-xs leading-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const PICKER_ITEM_ACTIVE = 'text-primary'
const PICKER_ITEM_IDLE = 'text-foreground hover:bg-accent'
const PICKER_ICON_CLASS =
  'flex size-12 shrink-0 items-center justify-center rounded-full transition-colors'
const PICKER_ACTIVE_RING =
  'ring-2 ring-primary ring-offset-2 ring-offset-background'

function topLevelWorkspaces(workspaces: AgentWorkspace[]): AgentWorkspace[] {
  const nested = new Set<string>()
  for (const list of groupWorktreesByParent(workspaces).values()) {
    for (const child of list) nested.add(child.id)
  }
  return workspaces.filter((workspace) => {
    if (!workspace.path) return false
    return !workspace.isWorktree || !nested.has(workspace.id)
  })
}

export function MobileHomeBar({
  projectFilter,
  onProjectFilterChange,
  filterOpen,
  onFilterOpenChange,
  onNewConversation,
  addActions,
  onAddAction
}: {
  projectFilter: string | null
  onProjectFilterChange: (workspaceId: string | null) => void
  filterOpen: boolean
  onFilterOpenChange: (open: boolean) => void
  /** 新建对话（按当前项目筛选落点） */
  onNewConversation: () => void
  addActions: WorkspaceAddActions['actions']
  onAddAction: (value: string) => void
}) {
  const { app } = useAppContext()
  const tr = useT()
  const [addOpen, setAddOpen] = useState(false)
  const projects = useMemo(() => topLevelWorkspaces(app.workspaces), [app.workspaces])
  const selected = projectFilter
    ? app.workspaces.find((workspace) => workspace.id === projectFilter) ?? null
    : null

  const select = (workspaceId: string | null): void => {
    onProjectFilterChange(workspaceId)
    onFilterOpenChange(false)
  }

  return (
    <header
      className="shrink-0 bg-background"
      style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}
    >
      <div className="flex h-14 items-center gap-2 px-3">
        <button
          type="button"
          aria-label={tr('项目筛选')}
          aria-expanded={filterOpen}
          onClick={() => onFilterOpenChange(!filterOpen)}
          className="flex min-w-0 flex-1 items-center rounded-lg py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate text-[1.375rem] leading-8 font-semibold text-foreground">
            {selected?.name ?? tr('全部项目')}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          {app.systemMonitorSettings?.enabled !== false && (
            <SystemMonitorBadge
              api={app.api}
              refreshIntervalMs={app.systemMonitorSettings?.refreshIntervalMs}
            />
          )}
          {/* 原会话顶栏的运行态入口（后台任务 / 传输 / SSH 隧道 / 保活终端）暂放首页顶栏 */}
          <BackgroundTasksBadge
            app={app}
            side="bottom"
            contentClassName="w-[calc(100vw-1rem)]"
          />
          <TransferBadge side="bottom" contentClassName="w-[calc(100vw-1rem)]" />
          <TunnelBadge side="bottom" />
          <TerminalSessionsBadge side="bottom" contentClassName="w-[calc(100vw-1rem)]" />
          <LiquidGlassButton
            tone="contrast"
            aria-label={tr('新对话')}
            title={tr('新对话')}
            onClick={onNewConversation}
            className="ml-0.5 flex size-10 shrink-0 items-center justify-center p-0 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <MessageSquarePlus aria-hidden className="size-5 shrink-0" />
          </LiquidGlassButton>
        </div>
      </div>

      {/* 项目列表展开 / 收起：用 grid 行高 0fr↔1fr 过渡，收起时向上收拢到顶栏下方。 */}
      <div
        aria-hidden={!filterOpen || undefined}
        inert={!filterOpen || undefined}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-[280ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
          filterOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="no-scrollbar flex gap-x-1 overflow-x-auto px-4 pb-3">
            <button
              type="button"
              aria-pressed={selected === null}
              onClick={() => select(null)}
              className={cn(
                PICKER_ITEM_CLASS,
                selected === null ? PICKER_ITEM_ACTIVE : PICKER_ITEM_IDLE
              )}
            >
              <span
                className={cn(
                  PICKER_ICON_CLASS,
                  'border bg-card',
                  selected === null
                    ? cn('border-primary text-primary', PICKER_ACTIVE_RING)
                    : 'border-border/70 text-foreground'
                )}
              >
                <Folder className="size-6" />
              </span>
              <span className="w-full truncate">{tr('全部')}</span>
            </button>
            {projects.map((workspace) => {
              const active = selected?.id === workspace.id
              return (
                <button
                  key={workspace.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => select(workspace.id)}
                  className={cn(
                    PICKER_ITEM_CLASS,
                    active ? PICKER_ITEM_ACTIVE : PICKER_ITEM_IDLE
                  )}
                >
                  <WorkspaceBadge
                    name={workspace.name}
                    iconData={workspace.iconData}
                    className={cn(
                      'size-12 rounded-full text-base [&>img]:rounded-full',
                      active && PICKER_ACTIVE_RING
                    )}
                  />
                  <span className="w-full truncate">{workspace.name}</span>
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className={cn(PICKER_ITEM_CLASS, 'text-primary hover:bg-primary-soft')}
            >
              <span
                className={cn(
                  PICKER_ICON_CLASS,
                  'border border-dashed border-primary/50 bg-card text-primary'
                )}
              >
                <Plus className="size-6" />
              </span>
              <span className="w-full truncate">{tr('添加')}</span>
            </button>
          </div>
        </div>
      </div>

      <ActionDrawer
        title={tr('添加项目')}
        cancelLabel={tr('取消')}
        open={addOpen}
        onOpenChange={setAddOpen}
      >
        <ActionDrawerContent>
          {addActions.map((action) => (
            <ActionDrawerItem
              key={action.value}
              onSelect={() => {
                setAddOpen(false)
                onAddAction(action.value)
              }}
            >
              <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
                {action.icon}
              </span>
              <span className="flex min-w-0 flex-col items-start">
                <span>{action.label}</span>
                {action.description && (
                  <span className="text-xs text-muted-foreground">{action.description}</span>
                )}
              </span>
            </ActionDrawerItem>
          ))}
        </ActionDrawerContent>
      </ActionDrawer>
    </header>
  )
}
