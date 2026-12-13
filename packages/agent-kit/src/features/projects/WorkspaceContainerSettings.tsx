/** 项目设置内的容器页：运行操作与限额表单共处一页，破坏性操作原地确认。 */
import { useEffect, useRef, useState } from 'react'
import { Loader2, Play, RotateCw, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import type { ContainerProjectState, ContainerProjectsSnapshot } from '@fizz/contracts/types'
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

export function WorkspaceContainerSettings({ app, workspace, onBusyChange }: {
  app: AgentApp
  workspace: AgentWorkspace
  onBusyChange: (busy: boolean) => void
}) {
  const tr = useT()
  const [busy, setBusy] = useState<'start' | 'stop' | 'restart' | null>(null)
  const [confirmation, setConfirmation] = useState<'stop' | 'restart' | null>(null)
  const [formBusy, setFormBusy] = useState(false)
  const stopButtonRef = useRef<HTMLButtonElement>(null)
  const restartButtonRef = useRef<HTMLButtonElement>(null)
  const previousConfirmationRef = useRef<typeof confirmation>(null)
  const snapshot = useStateValue<ContainerProjectsSnapshot>('containerProjects', { available: false, projects: [] })
  const project = snapshot.projects.find((item) => item.workspaceId === workspace.id)
  const state = project?.state

  useEffect(() => {
    const previous = previousConfirmationRef.current
    if (!confirmation && previous) {
      (previous === 'stop' ? stopButtonRef : restartButtonRef).current?.focus()
    }
    previousConfirmationRef.current = confirmation
  }, [confirmation])

  const run = async (action: 'start' | 'stop' | 'restart'): Promise<void> => {
    if (busy || formBusy || !app.api) return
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
        setConfirmation(null)
      }
    } catch (err) {
      toast.error(tr(action === 'start' ? '启动容器失败：{error}' : action === 'stop' ? '停止容器失败：{error}' : '重启容器失败：{error}', {
        error: err instanceof Error ? err.message : String(err)
      }))
    } finally {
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
      ) : confirmation ? (
        <section className="space-y-3 rounded-md border border-border p-3" aria-labelledby="container-action-title">
          <h3 id="container-action-title" className="text-sm font-medium">
            {tr(confirmation === 'stop' ? '停止「{name}」的容器？' : '重启「{name}」的容器？', { name: workspace.name })}
          </h3>
          <p id="container-action-description" className="text-xs leading-5 text-muted-foreground">
            {tr(confirmation === 'stop'
              ? '会停掉这个容器，正在跑的会话会中断（/workspace 里的项目文件不受影响）。停着的时候不占内存，下次打开这个项目会自动重新启动。'
              : '会在服务端停掉并重新创建这个容器，正在跑的会话会中断（/workspace 里的项目文件不受影响）。重建要等几十秒到几分钟，取决于镜像是否已经就绪。')}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" autoFocus disabled={busy !== null} onClick={() => setConfirmation(null)}>{tr('取消')}</Button>
            <Button size="sm" variant="destructive" aria-describedby="container-action-description" disabled={busy !== null} onClick={() => void run(confirmation)}>
              {busy && <Loader2 className="size-3.5 animate-spin" />}
              {tr(confirmation === 'stop' ? '停止容器' : '重启容器')}
            </Button>
          </div>
          {project?.error && <p role="alert" className="break-words text-xs text-destructive">{project.error}</p>}
        </section>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!app.api || busy !== null || formBusy || state === 'running' || state === 'starting' || state === 'stopping'} onClick={() => void run('start')}>
            {busy === 'start' ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}{tr('启动容器')}
          </Button>
          <Button ref={stopButtonRef} size="sm" variant="outline" disabled={!app.api || busy !== null || formBusy || state !== 'running'} onClick={() => setConfirmation('stop')}>
            <Square className="size-3.5" />{tr('停止容器')}
          </Button>
          <Button ref={restartButtonRef} size="sm" variant="outline" disabled={!app.api || busy !== null || formBusy || state === 'starting' || state === 'stopping'} onClick={() => setConfirmation('restart')}>
            <RotateCw className="size-3.5" />{tr('重启容器')}
          </Button>
          {project?.error && <p role="alert" className="w-full break-words text-xs text-destructive">{project.error}</p>}
        </div>
      )}
      {/* 确认态只隐藏表单，不卸载未保存的内存 / CPU 草稿。 */}
      {snapshot.available && (
        <div hidden={confirmation !== null}>
          <fieldset disabled={busy !== null} className="min-w-0 border-0 p-0">
            <legend className="sr-only">{tr('容器设置')}</legend>
            <ContainerSettingsForm app={app} workspace={workspace} onBusyChange={setFormBusy} />
          </fieldset>
        </div>
      )}
    </WorkspaceSettingsPage>
  )
}
