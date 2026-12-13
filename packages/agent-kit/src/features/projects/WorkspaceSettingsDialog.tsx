/**
 * 项目设置弹窗边界；UI 按初始提交 40c69588 的 SettingsDialog 还原。
 * 桌面左菜单 + 右内容（60dvh），手机菜单 / 详情两级（88dvh），不再整页堆叠所有表单。
 * 常规之外的页面首次访问才挂载，离开只隐藏；统一协调忙碌、成功落点和卸载取消，切页不丢草稿。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Box,
  Check,
  Cloud,
  Download,
  ExternalLink,
  Folder,
  GitFork,
  Loader2,
  Plug,
  Settings2,
  Trash2
} from 'lucide-react'
import { t } from '@fizz/i18n'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import type { SettingsNavigationGroup, SettingsNavigationItem } from '@fizz/ui/settings-navigation'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { PluginsPanel } from '@fizz/agent-kit/shared/components/PluginsPanel'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { useConversationSeenBlocker } from '@fizz/agent-kit/shared/hooks/use-conversation-seen-blocker'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { ManageWorktreesPage } from './ManageWorktreesPage'
import { ImportConversationsPage } from './ImportConversationsPage'
import { WorkspaceContainerSettings } from './WorkspaceContainerSettings'
import { WorkspaceIconField } from './WorkspaceIconField'
import { WorkspaceSettingsPanel } from './WorkspaceSettingsPanel'
import { visitSettingsPage, type SettingsNavigation } from './workspace-settings-navigation'

interface WorkspaceSettingsProps {
  app: AgentApp
  workspace: AgentWorkspace | null
  onOpenChange: (open: boolean) => void
  onWorkspaceCreated: (workspace: AgentWorkspace) => void
  onImported: (ids: string[], workspaceId: string) => void
}

type SectionBusyHandler = (busy: boolean) => void
export type WorkspaceSettingsPageId = 'general' | 'manage' | 'import' | 'plugins' | 'container'
/** 一个分节一个处理器：各自报各自的忙碌状态，外层只做「有一项在忙」的汇总。 */
type BusyHandlers = Record<WorkspaceSettingsPageId, SectionBusyHandler>
interface WorkspaceSettingsGroup extends SettingsNavigationGroup {
  items: (SettingsNavigationItem & { id: WorkspaceSettingsPageId })[]
}

/** 沿用早期设置的分组菜单，只把内容替换成当前项目支持的功能。 */
export function buildWorkspaceSettingsGroups(workspace: AgentWorkspace): WorkspaceSettingsGroup[] {
  const groups: WorkspaceSettingsGroup[] = [
    { title: t('基础'), items: [{ id: 'general', label: t('常规'), icon: Settings2 }] }
  ]
  if (!workspace.remote) {
    groups.push({ title: t('工作区'), items: [
      { id: 'manage', label: t('管理工作区'), icon: GitFork }
    ] })
  }
  const project: WorkspaceSettingsGroup = { title: t('项目'), items: [
    { id: 'import', label: t('导入会话'), icon: Download },
    { id: 'plugins', label: t('插件'), icon: Plug }
  ] }
  if (workspace.container) project.items.push({ id: 'container', label: t('容器'), icon: Box })
  groups.push(project)
  return groups
}

/** 成功落点也受全分节忙碌锁约束；并行操作只在全部结束后执行最后一个成功落点。 */
export function createWorkspaceSettingsCompletion() {
  const busy = new Set<string>()
  let pending: (() => void) | null = null
  let active = true
  const flush = (): void => {
    if (!active || busy.size || !pending) return
    const action = pending
    pending = null
    action()
  }
  return {
    setBusy: (section: string, value: boolean): void => {
      if (value) busy.add(section)
      else busy.delete(section)
      flush()
    },
    complete: (action: () => void): void => { if (active) { pending = action; flush() } },
    activate: (): void => { active = true },
    cancel: (): void => { active = false; pending = null }
  }
}

export function WorkspaceSettingsDialog(props: WorkspaceSettingsProps) {
  useConversationSeenBlocker(props.workspace !== null)
  const tr = useT()
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={props.workspace !== null} onOpenChange={(open) => { if (!busy) props.onOpenChange(open) }}>
      <DialogContent initialFocus={false} className="gap-3 p-3 overflow-hidden sm:max-w-[min(56rem,calc(100%-2rem))] max-md:flex max-md:h-[88dvh] max-md:flex-col">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{tr('项目设置')}</DialogTitle>
          <DialogDescription className="sr-only">{props.workspace?.name}</DialogDescription>
        </DialogHeader>
        {props.workspace && <WorkspaceSettingsContent {...props} key={props.workspace.id} workspace={props.workspace} onBusyChange={setBusy} />}
      </DialogContent>
    </Dialog>
  )
}

export function WorkspaceSettingsContent({
  app, workspace, onOpenChange, onWorkspaceCreated, onImported, onBusyChange
}: Omit<WorkspaceSettingsProps, 'workspace'> & {
  workspace: AgentWorkspace
  onBusyChange: (busy: boolean) => void
}) {
  useLanguage()
  const isMobile = useIsMobile()
  const groups = buildWorkspaceSettingsGroups(workspace)
  const available = groups.flatMap((group) => group.items.map((item) => item.id))
  const [navigation, setNavigation] = useState<SettingsNavigation<WorkspaceSettingsPageId>>({ active: 'general', visited: ['general'] })
  const [menuOpen, setMenuOpen] = useState(isMobile)
  const [busySections, setBusySections] = useState<Record<string, boolean>>({})
  const completion = useMemo(createWorkspaceSettingsCompletion, [])
  // 卸载先撤销落点，再让子分节清理 busy，防止清理阶段触发过期导航。
  useLayoutEffect(() => {
    completion.activate()
    return () => completion.cancel()
  }, [completion])
  // 每个分节各报各的忙碌状态；处理器引用必须稳定，否则子分节的 effect 每帧重跑。
  const busyHandlers = useMemo<BusyHandlers>(() => {
    const forSection = (id: string): SectionBusyHandler => (value) => {
      setBusySections((prev) => prev[id] === value ? prev : { ...prev, [id]: value })
      completion.setBusy(id, value)
    }
    return {
      general: forSection('general'), manage: forSection('manage'),
        import: forSection('import'), plugins: forSection('plugins'), container: forSection('container')
    }
  }, [completion])
  const busy = Object.values(busySections).some(Boolean)
  const active = available.includes(navigation.active) ? navigation.active : 'general'

  useEffect(() => {
    onBusyChange(busy)
    return () => onBusyChange(false)
  }, [busy, onBusyChange])

  return (
    <WorkspaceSettingsPanel
      groups={groups} value={active} isMobile={isMobile} menuOpen={menuOpen} busy={busy}
      onSelect={(item) => {
        if (busy) return
        setNavigation((prev) => visitSettingsPage(prev, item.id as WorkspaceSettingsPageId, available, busy))
        setMenuOpen(false)
      }}
      onBack={() => { if (!busy) setMenuOpen(true) }}
    >
      <WorkspaceSettingsPages
        app={app}
        workspace={workspace}
        active={active}
        visited={navigation.visited}
        busyHandlers={busyHandlers}
        onOpenChange={(open) => completion.complete(() => onOpenChange(open))}
        onWorkspaceCreated={(target) => completion.complete(() => {
          onOpenChange(false)
          onWorkspaceCreated(target)
        })}
        onImported={(ids, workspaceId) => completion.complete(() => {
          onOpenChange(false)
          onImported(ids, workspaceId)
        })}
      />
    </WorkspaceSettingsPanel>
  )
}

/** 每个访问过的分类保留独立的表单和滚动容器；不可用分类连隐藏页也不挂载。 */
export function WorkspaceSettingsPages({
  app, workspace, active, visited, busyHandlers, onOpenChange, onWorkspaceCreated, onImported
}: {
  app: AgentApp
  workspace: AgentWorkspace
  active: WorkspaceSettingsPageId
  visited: readonly WorkspaceSettingsPageId[]
  busyHandlers: BusyHandlers
  onOpenChange: (open: boolean) => void
  onWorkspaceCreated: (workspace: AgentWorkspace) => void
  onImported: (ids: string[], workspaceId: string) => void
}) {
  const dirMissing = !!workspace.dirMissing
  const pages = buildWorkspaceSettingsGroups(workspace).flatMap((group) => group.items)

  return (
    <>
      {pages.filter((page) => visited.includes(page.id)).map((page) => (
        <div
          key={page.id} data-workspace-settings-page={page.id}
          hidden={page.id !== active} inert={page.id !== active || undefined}
          role="region" aria-label={page.label}
          className="min-h-0 flex-1 overflow-auto overscroll-contain no-scrollbar py-1"
        >
          {page.id === 'general' && (
            <GeneralSection app={app} workspace={workspace} active={active === 'general'} onOpenChange={onOpenChange} onBusyChange={busyHandlers.general} />
          )}
          {page.id === 'manage' && (dirMissing ? <UnavailableNotice workspace={workspace} /> : (
            <ManageWorktreesPage app={app} workspace={workspace} onLoaded={onWorkspaceCreated} onBusyChange={busyHandlers.manage} />
          ))}
          {page.id === 'import' && (
            <ImportConversationsPage app={app} workspace={workspace} onBusyChange={busyHandlers.import} onImported={(ids) => onImported(ids, workspace.id)} />
          )}
          {page.id === 'plugins' && <PluginsPanel app={app} scope="workspace" workspaceId={workspace.id} inlineSettings onBusyChange={busyHandlers.plugins} />}
          {page.id === 'container' && (dirMissing ? <UnavailableNotice workspace={workspace} /> : (
            <WorkspaceContainerSettings app={app} workspace={workspace} active={active === 'container'} onBusyChange={busyHandlers.container} />
          ))}
        </div>
      ))}
    </>
  )
}

/** 常规：名称 + 图标 + 位置 + 就地移除；目录缺失只在这里提示一次。 */
function GeneralSection({ app, workspace, active, onOpenChange, onBusyChange }: {
  app: AgentApp
  workspace: AgentWorkspace
  active: boolean
  onOpenChange: (open: boolean) => void
  onBusyChange: (busy: boolean) => void
}) {
  const tr = useT()
  const host = getAgentHostOrNull()
  const [name, setName] = useState(workspace.name)
  const [saving, setSaving] = useState(false)
  const [iconSaving, setIconSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const savedName = useRef(workspace.name)
  const nameSaving = useRef(false)
  const busy = saving || iconSaving || removing
  const trimmed = name.trim()
  const dirMissing = !!workspace.dirMissing
  const canOpenDirectory = !!(host?.capabilities.localServer && host.openFileManagerAt && !workspace.remote && workspace.path)
  const remoteHostName = workspace.remote
    ? app.sshHosts.find((host) => host.id === workspace.remote?.hostId)?.name
    : undefined

  useEffect(() => { savedName.current = workspace.name }, [workspace.name])

  useEffect(() => {
    onBusyChange(busy)
    return () => onBusyChange(false)
  }, [busy, onBusyChange])

  const saveName = async (): Promise<void> => {
    // ref 同步挡住 Enter / blur 的重复请求；成功值不依赖工作区列表刷新时机。
    if (!trimmed || trimmed === savedName.current || nameSaving.current || removing) return
    nameSaving.current = true
    setSaving(true)
    try {
      if (await app.renameWorkspace(workspace.id, trimmed)) {
        savedName.current = trimmed
        setName(trimmed)
      } else toast.error(tr('改名失败'))
    } catch {
      toast.error(tr('改名失败'))
    } finally {
      nameSaving.current = false
      setSaving(false)
    }
  }

  const openDirectory = async (): Promise<void> => {
    if (!canOpenDirectory || !host?.openFileManagerAt || dirMissing || removing) return
    try {
      const result = await host.openFileManagerAt(workspace.path)
      if (!result.ok) toast.error(result.error ?? tr('打开文件管理器失败'))
    } catch {
      toast.error(tr('打开文件管理器失败'))
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="workspace-settings-name">{tr('名称')}</Label>
          <div className="flex items-center gap-2" aria-busy={saving || undefined}>
            <Input
              variant="muted"
              id="workspace-settings-name"
              className="min-w-0 flex-1"
              value={name}
              disabled={saving || removing}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => void saveName()}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.currentTarget.blur()
                }
              }}
            />
            {saving && <Loader2 aria-hidden className="size-3.5 animate-spin" />}
          </div>
        </div>
        <WorkspaceIconField app={app} workspace={workspace} disabled={removing} onBusyChange={setIconSaving} />
        <div className="space-y-2">
          <span className="block text-sm font-medium text-foreground">{tr('位置')}</span>
          <p className="flex items-start gap-1.5 break-all text-xs leading-5 text-muted-foreground">
            {workspace.remote ? <Cloud aria-hidden className="mt-0.5 size-3.5 shrink-0" /> : <Folder aria-hidden className="mt-0.5 size-3.5 shrink-0" />}
            <span className="min-w-0">
              {workspace.remote ? `${remoteHostName ?? tr('主机已删除')} · ${workspace.path}` : workspace.path}
              {canOpenDirectory && (
                <IconTip label={tr('在文件管理器中打开')}>
                  <Button
                    type="button" size="icon-xs" variant="ghost"
                    className="ml-1 inline-flex align-middle text-muted-foreground"
                    aria-label={tr('在文件管理器中打开')}
                    disabled={dirMissing || removing}
                    onClick={openDirectory}
                  >
                    <ExternalLink aria-hidden className="size-3.5" />
                  </Button>
                </IconTip>
              )}
            </span>
          </p>
          {dirMissing && <UnavailableNotice workspace={workspace} />}
        </div>
      </div>
      <WorkspaceRemoveAction
        app={app} workspace={workspace} active={active} busy={busy}
        onOpenChange={onOpenChange} onBusyChange={setRemoving}
      />
    </div>
  )
}

/** 与归档区一致：原位点两次确认，移开 / 失焦即反悔；触屏不会在抬手时撤销确认。 */
export function WorkspaceRemoveAction({ app, workspace, active, busy, onOpenChange, onBusyChange }: {
  app: AgentApp
  workspace: AgentWorkspace
  active: boolean
  busy: boolean
  onOpenChange: (open: boolean) => void
  onBusyChange: (busy: boolean) => void
}) {
  const tr = useT()
  const [confirming, setConfirming] = useState(false)
  const [deleteWorktree, setDeleteWorktree] = useState(false)
  const [removing, setRemoving] = useState(false)
  const removingRef = useRef(false)

  useEffect(() => {
    if (!active || busy) setConfirming(false)
    if (!active) setDeleteWorktree(false)
  }, [active, busy])

  useEffect(() => {
    onBusyChange(removing)
    return () => onBusyChange(false)
  }, [removing, onBusyChange])

  const remove = async (): Promise<void> => {
    if (!active || busy || removingRef.current) return
    removingRef.current = true
    setConfirming(false)
    setRemoving(true)
    try {
      const ok = await app.deleteWorkspace(workspace.id, { deleteWorktree: !!workspace.isWorktree && deleteWorktree })
      if (ok) onOpenChange(false)
      else toast.error(tr('移除工作区失败'))
    } catch {
      toast.error(tr('移除工作区失败'))
    } finally {
      removingRef.current = false
      setRemoving(false)
    }
  }

  return (
    <div className="space-y-2" aria-busy={removing || undefined}>
      <p id="workspace-settings-remove-description" className="text-xs leading-5 text-muted-foreground">
        {tr('「{name}」会从列表里移除，会话都留着 —— 把同一个目录重新加回来就能看到。它下面的 worktree 工作区会一起移出列表，定时任务会一起清掉；{files}', {
          name: workspace.name,
          files: workspace.isWorktree ? tr('磁盘上的文件默认不会动。') : tr('磁盘上的文件不会动。')
        })}
      </p>
      {workspace.isWorktree && (
        <label className="flex cursor-pointer items-start gap-2 text-xs">
          <Checkbox
            checked={deleteWorktree} disabled={busy || removing}
            onCheckedChange={(checked) => { setDeleteWorktree(checked === true); setConfirming(false) }}
            className="mt-0.5"
          />
          <span>
            <span className="block font-medium">{tr('同时删除 git worktree')}</span>
            <span className="block text-muted-foreground">
              {tr('连目录一起删掉（{path}），未提交的改动会丢；分支保留。这个 worktree 的会话也会一起删掉 —— 目录没了就再也打不开。', { path: workspace.path })}
            </span>
          </span>
        </label>
      )}
      <Button
        type="button" size="sm" data-workspace-remove=""
        variant={confirming ? 'destructive' : 'outline'}
        className={confirming ? undefined : 'text-destructive hover:text-destructive'}
        disabled={busy || removing}
        aria-describedby="workspace-settings-remove-description"
        onMouseLeave={() => setConfirming(false)}
        onBlur={() => setConfirming(false)}
        onClick={() => {
          if (!active || busy || removingRef.current) return
          if (confirming) void remove()
          else setConfirming(true)
        }}
      >
        {removing ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : confirming ? <Check className="size-3.5" /> : <Trash2 className="size-3.5" />}
        <span aria-live="polite">{removing ? tr('正在移除…') : confirming ? tr('确认移除吗？') : tr('移除工作区')}</span>
      </Button>
    </div>
  )
}

function UnavailableNotice({ workspace }: { workspace: AgentWorkspace }) {
  const tr = useT()
  return (
    <p role="alert" className="break-words text-xs text-destructive">
      {workspace.remote
        ? tr('远端目录不可用：{path}（目录不存在，或主机当前不可达）', { path: workspace.path })
        : tr('工作区目录不存在：{path}（可能已被删除或移动）', { path: workspace.path })}
    </p>
  )
}
