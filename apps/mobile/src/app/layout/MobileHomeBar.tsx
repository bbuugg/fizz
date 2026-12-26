/**
 * 手机首页顶栏：左侧项目筛选 + 点击后展开的横向项目列表（可添加项目），
 * 右侧「新对话」按钮左边放系统监控 / 后台任务 / 保活终端徽标；传输与隧道徽标仍在下方状态条。
 */
import { useMemo } from 'react'
import { Folder, ListFilter, MessageSquarePlus, Plus } from 'lucide-react'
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
  onOpenAdd
}: {
  projectFilter: string | null
  onProjectFilterChange: (workspaceId: string | null) => void
  filterOpen: boolean
  onFilterOpenChange: (open: boolean) => void
  /** 新建对话（按当前项目筛选落点） */
  onNewConversation: () => void
  /** 打开「新建工作区」动作抽屉（由外壳挂载共享的手机版新建工作区流程） */
  onOpenAdd: () => void
}) {
  const { app } = useAppContext()
  const tr = useT()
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
      className="relative z-10 shrink-0 bg-background"
      style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}
    >
      <div className="flex h-14 items-center gap-2 px-3">
        <button
          type="button"
          aria-label={`${tr('项目筛选')}：${selected?.name ?? tr('全部项目')}`}
          aria-expanded={filterOpen}
          onClick={() => onFilterOpenChange(!filterOpen)}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg pl-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate text-[1.375rem] leading-8 font-semibold text-foreground">
            {selected?.name ?? tr('全部项目')}
          </span>
          <ListFilter aria-hidden className={cn('size-4 shrink-0', filterOpen || selected ? 'text-primary' : 'text-muted-foreground')} />
        </button>
        <div className="flex h-10 shrink-0 items-center gap-0.5 [&>button]:h-9 [&>button]:rounded-full [&>button]:px-2">
          {app.systemMonitorSettings?.enabled !== false && (
            <SystemMonitorBadge
              api={app.api}
              refreshIntervalMs={app.systemMonitorSettings?.refreshIntervalMs}
              side="bottom"
              className="h-9 w-auto gap-1.5 rounded-full px-2 text-[0.6875rem]"
            />
          )}
          <BackgroundTasksBadge app={app} side="bottom" contentClassName="w-[calc(100vw-1rem)]" />
          <TerminalSessionsBadge side="bottom" contentClassName="w-[calc(100vw-1rem)]" />
        </div>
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

      <MobileHomeStatus />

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
              onClick={onOpenAdd}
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

    </header>
  )
}

export function MobileHomeStatus() {
  return (
    <div className="mobile-home-status no-scrollbar flex h-10 shrink-0 snap-x items-center gap-1 overflow-x-auto px-3 empty:hidden">
      <TransferBadge side="bottom" contentClassName="w-[calc(100vw-1rem)]" />
      <TunnelBadge side="bottom" />
    </div>
  )
}
