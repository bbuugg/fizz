"use client";

/**
 * 手机版「定时任务」页（底部胶囊导航中间的页签）。
 *
 * 不复用共享的 `TriggersPanel`：它是桌面主区域标签页的「左列清单 + 右列详情」双栏布局，
 * 在 390px 宽的屏上变成上下两块、清单和详情挤在同一页，操作按钮也得先选中再往下找。
 * 这里按手机形态拆成两层：
 * - 根页：分组清单（点一行进详情，右侧开关直接启停）；
 * - 详情页：压进 `MobilePageStack`，自带标题栏与左上角返回，支持跟手右滑返回 / 安卓返回。
 * - 从运行记录进入会话：会话页由外壳挂成全局上层，返回时外壳仍停在定时任务页签，
 *   本页详情（`covered` 时保留）也随之原样露出。
 *
 * 数据与文案口径仍与桌面共用（`useAppContext().triggers`、`trigger-display`），
 * 编辑表单复用 `TriggerEditDialog`（手机壳会自动渲染成底部抽屉）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  CalendarClock,
  Folder,
  FolderPlus,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert
} from 'lucide-react'
import type { TaskTrigger } from '@fizz/contracts/types'
import { Switch } from '@fizz/ui/switch'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { permissionOption } from '@fizz/agent-kit/shared/lib/permission'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { reasoningEffortLabel } from '@fizz/agent-kit/features/chat/ReasoningEffortPanel'
import { TriggerEditDialog } from '@fizz/agent-kit/features/tasks/TriggerEditDialog'
import { ConfirmDeleteDialog } from '@fizz/agent-kit/shared/components/ConfirmDeleteDialog'
import {
  lastText,
  modelTextOf,
  ORPHAN_NAME,
  RECENT_MS,
  scheduleText,
  shortTime,
  triggerIcon,
  UNBOUND_NAME
} from '@fizz/agent-kit/features/tasks/trigger-display'
import { useAndroidBackHandler } from '@/app/android-back'
import {
  MOBILE_PAGE_LEAVE_MS,
  MobilePageStack
} from '@/app/layout/MobilePageStack'
import {
  MOBILE_HEADER_GLASS_BUTTON,
  MobileSubpageHeader
} from '@/app/layout/MobileSubpageHeader'
import { LiquidGlassButton } from '@fizz/ui/liquid-glass'

const HEADER_ACTION =
  'flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

const DETAIL_ACTION =
  'flex h-10 min-w-0 items-center justify-center gap-1.5 rounded-full border px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function InfoRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-3 px-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  )
}

export function MobileTriggersPage({
  active,
  covered = false,
  onOpenConversation,
  onDetailActiveChange
}: {
  /** 当前是否在胶囊导航的「定时任务」页签前台 */
  active: boolean
  /** 被全局会话页等更高层整页盖住：保留当前详情与现场，但让出手势 / 返回键 */
  covered?: boolean
  /** 打开运行记录里的会话：由外壳切到会话内容屏，返回时仍回到定时任务页 */
  onOpenConversation: (conversationId: string, workspaceId?: string) => void
  /** 是否停留在任务详情页（外层分页器据此让路给右滑返回） */
  onDetailActiveChange?: (active: boolean) => void
}) {
  const { app, triggers, openSettingsTab } = useAppContext()
  const t = useT()
  const [now, setNow] = useState(() => Date.now())
  const [refreshing, setRefreshing] = useState(false)

  /** 详情页：`id` 指向任务，`open: false` 表示正在滑出、动画结束后移除 */
  const [detail, setDetail] = useState<{ id: string; open: boolean } | null>(null)
  const detailTimerRef = useRef<number | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const [editing, setEditing] = useState<TaskTrigger | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const interactive = active && !covered

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    void triggers.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- triggers 每次渲染都是新对象，只认挂载
  }, [])

  const clearDetailTimer = useCallback((): void => {
    if (detailTimerRef.current !== null) {
      window.clearTimeout(detailTimerRef.current)
      detailTimerRef.current = null
    }
  }, [])

  useEffect(
    () => () => {
      clearDetailTimer()
    },
    [clearDetailTimer]
  )

  const popDetail = useCallback((): void => {
    clearDetailTimer()
    setDeleteOpen(false)
    setDetail((prev) => (prev ? { ...prev, open: false } : null))
    detailTimerRef.current = window.setTimeout(() => {
      detailTimerRef.current = null
      setDetail((prev) => (prev && !prev.open ? null : prev))
    }, MOBILE_PAGE_LEAVE_MS)
  }, [clearDetailTimer])

  const openDetail = (trigger: TaskTrigger): void => {
    clearDetailTimer()
    setDeleteOpen(false)
    setDetail({ id: trigger.id, open: true })
  }

  // 离开定时任务页签后清掉详情，回来落回分组清单（滑出动画播完再清，避免闪回）
  useEffect(() => {
    if (active) return
    const timer = window.setTimeout(() => {
      clearDetailTimer()
      setDetail(null)
      setDeleteOpen(false)
    }, MOBILE_PAGE_LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [active, clearDetailTimer])

  const selectedLive = useMemo(
    () =>
      detail ? (triggers.list.find((trigger) => trigger.id === detail.id) ?? null) : null,
    [detail, triggers.list]
  )
  const lastSelectedRef = useRef<TaskTrigger | null>(null)
  if (selectedLive) lastSelectedRef.current = selectedLive
  // 删除后列表先更新、详情要等滑出动画播完才卸载：这段窗口用最后一份快照撑住内容
  const selected = detail ? (selectedLive ?? lastSelectedRef.current) : null

  const detailActive = detail !== null
  useEffect(() => {
    onDetailActiveChange?.(detailActive)
  }, [detailActive, onDetailActiveChange])

  useAndroidBackHandler(() => {
    if (!interactive || !detail) return false
    if (detail.open) popDetail()
    return true
  })

  const byWorkspace = useMemo(() => {
    const map = new Map<string, TaskTrigger[]>()
    for (const trigger of triggers.list) {
      const key = trigger.workspaceId || UNBOUND_NAME
      const list = map.get(key) ?? []
      list.push(trigger)
      map.set(key, list)
    }
    for (const list of map.values()) list.sort((a, b) => b.createdAt - a.createdAt)
    return map
  }, [triggers.list])

  const groups = useMemo(() => {
    const known = app.workspaces
      .filter((workspace) => byWorkspace.has(workspace.id))
      .map((workspace) => ({ id: workspace.id, name: workspace.name }))
    const orphans = [...byWorkspace.keys()]
      .filter((id) => !app.workspaces.some((workspace) => workspace.id === id))
      .map((id) => ({ id, name: ORPHAN_NAME }))
    return [...known, ...orphans]
  }, [app.workspaces, byWorkspace])

  const total = triggers.list.length

  const workspaceNameOf = (id?: string): string => {
    if (!id) return t(UNBOUND_NAME)
    return app.workspaces.find((workspace) => workspace.id === id)?.name ?? t(ORPHAN_NAME)
  }

  const selectedWorkspaceMissing = !!(
    selected?.workspaceId &&
    app.workspaces.find((workspace) => workspace.id === selected.workspaceId)?.dirMissing
  )

  const runs = (() => {
    if (!selected) return []
    const ids = selected.conversationIds?.length
      ? selected.conversationIds
      : selected.lastConversationId
        ? [selected.lastConversationId]
        : []
    return ids
      .map((id) => app.conversations.find((c) => c.id === id))
      .filter((c) => c !== undefined)
  })()
  const missingRuns = (() => {
    if (!selected) return 0
    const ids = selected.conversationIds?.length
      ? selected.conversationIds
      : selected.lastConversationId
        ? [selected.lastConversationId]
        : []
    return ids.length - runs.length
  })()

  const openCreate = (): void => {
    setEditing(null)
    setEditOpen(true)
  }

  const openEdit = (trigger: TaskTrigger): void => {
    setEditing(trigger)
    setEditOpen(true)
  }

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await triggers.refresh()
    } finally {
      setRefreshing(false)
    }
  }

  const runNow = async (trigger: TaskTrigger): Promise<void> => {
    try {
      await triggers.runTrigger(trigger.id)
      toast.success(t('已开始运行「{name}」', { name: trigger.name }))
    } catch {
      // 失败提示由 useTriggers 里的 run() 统一 toast
    }
  }

  const renderRow = (trigger: TaskTrigger) => {
    const Icon = triggerIcon(trigger)
    const recent =
      trigger.lastTriggeredAt !== undefined && now - trigger.lastTriggeredAt < RECENT_MS
    return (
      <div
        key={trigger.id}
        className={cn(
          'flex items-center gap-2 px-4 transition-colors',
          !trigger.enabled && 'opacity-60'
        )}
      >
        <button
          type="button"
          onClick={() => openDetail(trigger)}
          className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left focus-visible:outline-none active:opacity-70"
        >
          <span
            className={cn(
              'relative flex size-11 shrink-0 items-center justify-center rounded-full',
              recent
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-500'
                : 'bg-secondary text-muted-foreground'
            )}
          >
            <Icon className="size-5" />
            {recent && (
              <span
                className="absolute top-0.5 right-0.5 size-2 animate-pulse rounded-full bg-emerald-500"
                aria-label={t('刚触发过')}
              />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-[0.9375rem] leading-snug font-medium text-foreground">
              {trigger.name}
            </span>
            <span className="truncate text-xs leading-5 text-muted-foreground">
              {scheduleText(trigger)} · {lastText(trigger, now)}
            </span>
          </span>
        </button>
        <Switch
          checked={trigger.enabled}
          onCheckedChange={(checked) => void triggers.toggleTrigger(trigger.id, checked)}
          aria-label={trigger.enabled ? t('停用定时任务') : t('启用定时任务')}
        />
      </div>
    )
  }

  const base = (
    <>
      <header className="flex h-14 shrink-0 items-center gap-2 px-3">
        <span className="flex size-10 shrink-0 items-center justify-center text-muted-foreground">
          <CalendarClock className="size-6" />
        </span>
        <h1 className="min-w-0 flex-1 truncate text-lg font-medium text-foreground">
          {t('定时任务')}
        </h1>
        <button
          type="button"
          aria-label={t('刷新')}
          title={t('刷新')}
          disabled={refreshing}
          onClick={() => void refresh()}
          className={HEADER_ACTION}
        >
          <RefreshCw className={cn('size-5', refreshing && 'animate-spin')} />
        </button>
        <button
          type="button"
          aria-label={t('新建定时任务')}
          title={t('新建定时任务')}
          onClick={openCreate}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-secondary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="size-5" />
        </button>
      </header>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
        style={{ paddingBottom: 'var(--mobile-bottom-nav-space)' }}
      >
        {triggers.loading && total === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('正在加载定时任务…')}
          </div>
        ) : total === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-secondary text-muted-foreground">
              <CalendarClock className="size-7" />
            </span>
            <p className="text-sm font-medium text-foreground">{t('还没有定时任务')}</p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-1 flex h-10 items-center gap-1.5 rounded-full px-4 text-sm text-primary transition-opacity active:opacity-70"
            >
              <Plus className="size-4" />
              {t('新建定时任务')}
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-col pb-2">
              {groups.map((group) => (
                <div key={group.id} className="flex flex-col">
                  <div
                    className={cn(
                      'flex items-center gap-1.5 px-4 pt-3 pb-1 text-xs font-medium',
                      group.name === ORPHAN_NAME
                        ? 'text-amber-600 dark:text-amber-500'
                        : 'text-muted-foreground'
                    )}
                  >
                    <Folder className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                      {group.name === ORPHAN_NAME ? t(ORPHAN_NAME) : group.name}
                    </span>
                  </div>
                  {(byWorkspace.get(group.id) ?? []).map(renderRow)}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  )

  const detailContent = selected ? (
    <>
      <MobileSubpageHeader
        safeAreaTop={false}
        title={selected.name}
        backLabel={t('返回定时任务')}
        onBack={popDetail}
        right={
          <LiquidGlassButton
            tone="contrast"
            aria-label={t('编辑定时任务')}
            title={t('编辑定时任务')}
            onClick={() => openEdit(selected)}
            className={MOBILE_HEADER_GLASS_BUTTON}
          >
            <Pencil className="size-5" />
          </LiquidGlassButton>
        }
      />

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
        style={{ paddingBottom: 'calc(var(--safe-area-inset-bottom, 0px) + 1.5rem)' }}
      >
        <div className="flex flex-col gap-5 px-4 pt-2">
          <section className="rounded-2xl bg-secondary/35 p-4">
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-background text-muted-foreground">
                {(() => {
                  const Icon = triggerIcon(selected)
                  return <Icon className="size-5" />
                })()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  {selected.workspaceId ? (
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <FolderPlus className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 truncate">
                    {workspaceNameOf(selected.workspaceId)}
                  </span>
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      selected.enabled ? 'bg-emerald-500' : 'bg-muted-foreground'
                    )}
                  />
                  <span
                    className={cn(
                      'shrink-0',
                      selected.enabled && 'text-emerald-600 dark:text-emerald-500'
                    )}
                  >
                    {selected.enabled ? t('启用中') : t('已停用')}
                  </span>
                  <span className="min-w-0 truncate">· {lastText(selected, now)}</span>
                </p>
              </div>
              <Switch
                checked={selected.enabled}
                onCheckedChange={(checked) =>
                  void triggers.toggleTrigger(selected.id, checked)
                }
                aria-label={selected.enabled ? t('停用定时任务') : t('启用定时任务')}
              />
            </div>

            {selectedWorkspaceMissing && (
              <p className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive">
                {t('（目录不存在，触发会被跳过）')}
              </p>
            )}

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void runNow(selected)}
                className={cn(
                  DETAIL_ACTION,
                  'border-border/60 bg-background text-foreground active:bg-secondary'
                )}
              >
                <Play className="size-4 shrink-0" />
                <span className="truncate">{t('立即运行')}</span>
              </button>
              <button
                type="button"
                aria-label={t('删除定时任务')}
                onClick={() => setDeleteOpen(true)}
                className={cn(
                  DETAIL_ACTION,
                  'border-border/60 bg-background text-destructive active:bg-destructive/10'
                )}
              >
                <Trash2 className="size-4 shrink-0" />
                <span className="truncate">{t('删除')}</span>
              </button>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl bg-secondary/25">
            <dl className="divide-y divide-border/40">
              <InfoRow label={t('触发方式')}>
                <span className="break-all">{scheduleText(selected)}</span>
              </InfoRow>
              <InfoRow label={t('上次触发')}>{lastText(selected, now)}</InfoRow>
              <InfoRow label={t('创建时间')}>
                {new Date(selected.createdAt).toLocaleString()}
              </InfoRow>
              <InfoRow label={t('权限')}>
                <span
                  className={cn(
                    (selected.template.permissionMode ?? 'full') === 'confirm' &&
                      'text-amber-600 dark:text-amber-500'
                  )}
                >
                  {permissionOption(selected.template.permissionMode ?? 'full').label}
                  {(selected.template.permissionMode ?? 'full') === 'confirm' && (
                    <span className="mt-0.5 block text-xs">
                      {t('（无人值守时会拒绝写操作）')}
                    </span>
                  )}
                </span>
              </InfoRow>
              <InfoRow label={t('模型 / Agent')}>
                {modelTextOf(selected.template, app.models, app.acpAgents)}
              </InfoRow>
              <InfoRow label={t('思考强度')}>
                {selected.template.backend === 'acp'
                  ? t('不适用（外部 Agent 自带）')
                  : t(reasoningEffortLabel(selected.template.reasoningEffort))}
              </InfoRow>
              {selected.template.backend === 'acp' ? (
                <InfoRow label={t('浏览器 / MCP')}>
                  {t('不适用（外部 Agent 自带工具）')}
                </InfoRow>
              ) : (
                <>
                  <InfoRow label={t('浏览器')}>
                    {selected.template.browserSettings
                      ? selected.template.browserSettings.enabled
                        ? t('开启')
                        : t('关闭')
                      : t('跟随全局默认')}
                  </InfoRow>
                  <InfoRow label="MCP">
                    {selected.template.mcpServerIds?.length
                      ? selected.template.mcpServerIds
                          .map(
                            (id) =>
                              app.mcpServers.find((server) => server.id === id)?.name ?? id
                          )
                          .join('、')
                      : t('不挂')}
                  </InfoRow>
                </>
              )}
            </dl>
          </section>

          <section className="space-y-1.5">
            <h3 className="px-1 text-xs font-medium text-muted-foreground">
              {t('需求')}
            </h3>
            {selected.template.prompt ? (
              <pre className="max-h-72 overflow-auto rounded-2xl border border-border/60 bg-muted/30 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                {selected.template.prompt}
              </pre>
            ) : (
              <p className="rounded-2xl bg-secondary/25 px-4 py-3 text-xs text-muted-foreground">
                {t('（没有填需求）')}
              </p>
            )}
          </section>

          <section className="space-y-1.5">
            <h3 className="px-1 text-xs font-medium text-muted-foreground">
              {t('运行记录')}
            </h3>
            {runs.length === 0 ? (
              <p className="rounded-2xl bg-secondary/25 px-4 py-3 text-xs leading-5 text-muted-foreground">
                {selected.enabled
                  ? t('还没跑过：到点会在侧栏里出现一个会话。')
                  : t('还没跑过（现在是停用状态）。')}
              </p>
            ) : (
              <div className="divide-y divide-border/40 overflow-hidden rounded-2xl bg-secondary/25">
                {runs.map((conversation) => (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() =>
                      onOpenConversation(conversation.id, conversation.workspaceId)
                    }
                    title={t('打开这个会话：{title}', {
                      title: conversationTitle(conversation.title)
                    })}
                    className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors active:bg-foreground/5"
                  >
                    <MessageSquare className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {conversationTitle(conversation.title)}
                    </span>
                    {conversation.unseen && (
                      <span
                        aria-label={t('未查看')}
                        className="size-1.5 shrink-0 rounded-full bg-destructive"
                      />
                    )}
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {shortTime(conversation.createdAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {missingRuns > 0 && (
              <p className="px-1 text-xs text-muted-foreground">
                {t('部分运行记录对应的会话已被删除，不再列出。')}
              </p>
            )}
          </section>

          <p className="flex items-start gap-1.5 px-1 text-xs leading-5 text-muted-foreground">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t('跑出来的会话与手动新建的一样。')}
              {t('每次触发都落在上面那个工作区。')}
            </span>
          </p>
        </div>
      </div>
    </>
  ) : null

  return (
    <div
      className="flex h-full min-h-0 w-full flex-col bg-background text-foreground"
      style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}
    >
      <MobilePageStack
        className="min-h-0 flex-1 bg-background"
        baseClassName="bg-background"
        active={interactive}
        base={base}
        pages={
          detail && detailContent
            ? [
                {
                  key: 'trigger-detail',
                  open: detail.open,
                  onBack: popDetail,
                  layerClassName: 'bg-background',
                  content: detailContent
                }
              ]
            : []
        }
        onPop={popDetail}
      />

      <ConfirmDeleteDialog
        open={deleteOpen && selected !== null}
        title={t('删除定时任务？')}
        description={
          selected
            ? t('「{name}」将被删除，该操作不可撤销。', { name: selected.name })
            : ''
        }
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => {
          setDeleteOpen(false)
          if (!selected) return
          popDetail()
          void triggers.deleteTrigger(selected.id)
        }}
      />

      <TriggerEditDialog
        app={app}
        triggers={triggers}
        workspaces={app.workspaces.filter((workspace) => workspace.path)}
        models={app.models}
        acpAgents={app.acpAgents}
        mcpServers={app.mcpServers}
        defaultPermissionMode={app.permissionMode}
        browserInstalled={app.browserInstalled}
        defaultContextWindow={app.defaultContextWindow ?? undefined}
        onOpenSettings={openSettingsTab}
        trigger={editing}
        open={editOpen}
        onOpenChange={(next) => {
          setEditOpen(next)
          if (!next) setEditing(null)
        }}
      />
    </div>
  )
}
