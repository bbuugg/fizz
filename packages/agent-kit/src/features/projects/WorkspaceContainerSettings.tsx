/** 项目设置内的容器页：运行操作与限额表单共处一页；与移除工作区一致，原位二次点击确认。 */
import { useEffect, useId, useRef, useState } from 'react'
import { Check, Loader2, Play, RotateCw, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { ContainerProjectState, ContainerProjectsSnapshot } from '@fizz/workspace/container-types'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useStateValue } from '@fizz/agent-kit/shared/lib/state-ws'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { ContainerSettingsForm } from './ContainerSettingsForm'
import { WorkspaceSettingsPage } from './WorkspaceSettingsPage'

const CONTAINER_LABEL: Record<ContainerProjectState['state'], string> = {
  running: '容器运行中',
  starting: '容器启动中…',
  stopping: '容器正在停止…',
  error: '容器启动失败',
  stopped: '容器已停止'
}

export function WorkspaceContainerSettings({ app, workspace, active, onBusyChange }: {
  app: AgentApp
  workspace: AgentWorkspace
  active: boolean
  onBusyChange: (busy: boolean) => void
}) {
  const tr = useT()
  const [busy, setBusy] = useState<'start' | 'stop' | 'restart' | null>(null)
  const [confirmation, setConfirmation] = useState<'start' | 'stop' | 'restart' | null>(null)
  const [formBusy, setFormBusy] = useState(false)
  const runningRef = useRef(false)
  const descriptionId = useId()
  const snapshot = useStateValue<ContainerProjectsSnapshot>('containerProjects', { available: false, projects: [] })
  const project = snapshot.projects.find((item) => item.workspaceId === workspace.id)
  const state = project?.state

  useEffect(() => {
    setConfirmation(null)
  }, [active, state, snapshot.available, formBusy, workspace.id])

  const run = async (action: 'start' | 'stop' | 'restart'): Promise<void> => {
    if (!active || busy || formBusy || runningRef.current || !app.api) return
    runningRef.current = true
    setConfirmation(null)
    setBusy(action)
    try {
      const result = action === 'start'
        ? await app.api.startContainerProject(workspace.id)
        : action === 'stop'
          ? await app.api.stopContainerProject(workspace.id)
          : await app.api.rebuildContainerProject(workspace.id)
      const failure = result.snapshot.projects.find((item) => item.workspaceId === workspace.id)?.error
      if (failure) toast.error(tr('容器没起来：{error}', { error: failure }))
      else {
        toast.success(tr(action === 'start' ? '「{name}」的容器已启动' : action === 'stop' ? '「{name}」的容器已停止' : '「{name}」的容器已重启', { name: workspace.name }))
      }
    } catch (err) {
      toast.error(tr(action === 'start' ? '启动容器失败：{error}' : action === 'stop' ? '停止容器失败：{error}' : '重启容器失败：{error}', {
        error: err instanceof Error ? err.message : String(err)
      }))
    } finally {
      runningRef.current = false
      setBusy(null)
    }
  }

  return (
    <WorkspaceSettingsPage
      title={tr('容器状态')}
      description={project ? tr(CONTAINER_LABEL[project.state]) : tr('容器状态暂不可用')}
      busy={busy !== null || formBusy}
      onBusyChange={onBusyChange}
    >
      {!snapshot.available ? (
        <p className="text-xs text-muted-foreground">{tr('容器服务不可用，请检查服务端 Docker 配置。')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {([
            { action: 'start', label: '启动容器', confirm: '确认启动吗？', pending: '启动中…', Icon: Play, unavailable: state === 'running' || state === 'starting' || state === 'stopping' },
            { action: 'stop', label: '停止容器', confirm: '确认停止吗？', pending: '停止中…', Icon: Square, unavailable: state !== 'running' },
            { action: 'restart', label: '重启容器', confirm: '确认重启吗？', pending: '重启中…', Icon: RotateCw, unavailable: state === 'starting' || state === 'stopping' },
          ] as const).map(({ action, label, confirm, pending, Icon, unavailable }) => (
            <Button
              key={action} type="button" size="sm"
              variant={confirmation === action ? 'destructive' : 'outline'}
              disabled={!active || !app.api || busy !== null || formBusy || unavailable}
              aria-describedby={confirmation === action && action !== 'start' ? descriptionId : undefined}
              onMouseLeave={() => setConfirmation(null)}
              onBlur={() => setConfirmation(null)}
              onClick={() => {
                if (confirmation === action) void run(action)
                else setConfirmation(action)
              }}
            >
              {busy === action ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : confirmation === action ? <Check aria-hidden className="size-3.5" /> : <Icon aria-hidden className="size-3.5" />}
              <span aria-live="polite">{tr(busy === action ? pending : confirmation === action ? confirm : label)}</span>
            </Button>
          ))}
          {(confirmation === 'stop' || confirmation === 'restart') && (
            <p id={descriptionId} className="w-full text-xs leading-5 text-muted-foreground">
              {tr(confirmation === 'stop'
                ? '会停掉这个容器，正在跑的会话会中断（/workspace 里的项目文件不受影响）。停着的时候不占内存，需要时请手动启动。'
                : '会在服务端停掉并重新创建这个容器，正在跑的会话会中断（/workspace 里的项目文件不受影响）。重建要等几十秒到几分钟，取决于镜像是否已经就绪。')}
            </p>
          )}
          {project?.error && <p role="alert" className="w-full break-words text-xs text-destructive">{project.error}</p>}
        </div>
      )}
      {snapshot.available && (
        <div>
          <fieldset disabled={busy !== null} className="min-w-0 border-0 p-0">
            <legend className="sr-only">{tr('容器设置')}</legend>
            <ContainerSettingsForm app={app} workspace={workspace} onBusyChange={setFormBusy} />
          </fieldset>
        </div>
      )}
    </WorkspaceSettingsPage>
  )
}
