/**
 * 手机版「新建工作区」流程：底部动作抽屉 + 远端主机抽屉 + 远端目录抽屉，不经过命令面板。
 *
 * 四条入口仍来自 `useWorkspaceAddActions`（与桌面命令面板同源）：
 * - 选择文件夹：关闭抽屉后弹内置目录浏览抽屉（`ServerDirPicker`）；
 * - 从 Git 导入 / 新建容器型项目：走共享的新建弹窗（手机端 `Dialog` 自动呈现为抽屉）；
 * - 连接远端服务器：先在抽屉里选 SSH 主机，再用 SFTP 数据源打开远端目录抽屉。
 */
import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import {
  ACTION_DRAWER_ITEM_CLASS,
  ActionDrawer,
  ActionDrawerContent
} from '@fizz/ui/action-drawer'
import { ServerDirPicker } from '@fizz/agent-kit/shared/components/ServerDirPicker'
import { hostPaletteFields } from '@fizz/agent-kit/features/hosts/host-format'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { HostConfig } from '@fizz/workspace/host-types'
import {
  ADD_REMOTE_ACTION,
  useWorkspaceAddActions
} from '@fizz/agent-kit/features/chat/workspace-add-actions'

export function MobileWorkspaceAddFlow({
  app,
  open,
  onOpenChange,
  onAdded
}: {
  app: AgentApp
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded?: (workspace: AgentWorkspace) => void
}) {
  const tr = useT()
  const flow = useWorkspaceAddActions(app, onAdded)
  const [view, setView] = useState<'actions' | 'hosts'>('actions')
  const [remoteTarget, setRemoteTarget] = useState<{ host: HostConfig; label: string } | null>(null)

  useEffect(() => {
    if (open) setView('actions')
  }, [open])

  return (
    <>
      <ActionDrawer
        title={view === 'hosts' ? tr('连接远端服务器') : tr('新建工作区')}
        cancelLabel={tr('取消')}
        open={open}
        onOpenChange={onOpenChange}
      >
        <ActionDrawerContent>
          {view === 'hosts' ? (
            <>
              <button
                type="button"
                className={ACTION_DRAWER_ITEM_CLASS}
                onClick={() => setView('actions')}
              >
                <ArrowLeft aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                {tr('返回新建工作区')}
              </button>
              {flow.remoteHosts.length === 0 ? (
                <p className="px-3 py-3 text-sm leading-5 text-muted-foreground">
                  {tr('还没有 SSH 主机：先在「主机」里添加一台，再回来选它。')}
                </p>
              ) : (
                flow.remoteHosts.map((host) => {
                  const { label, subtitle } = hostPaletteFields(host)
                  return (
                    <button
                      key={host.id}
                      type="button"
                      className={ACTION_DRAWER_ITEM_CLASS}
                      onClick={() => {
                        onOpenChange(false)
                        setRemoteTarget({ host, label })
                      }}
                    >
                      <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                        <span className="truncate">{label}</span>
                        {subtitle && (
                          <span className="truncate text-xs text-muted-foreground">
                            {subtitle}
                          </span>
                        )}
                      </span>
                    </button>
                  )
                })
              )}
            </>
          ) : (
            flow.actions.map((action) => (
              <button
                key={action.value}
                type="button"
                className={ACTION_DRAWER_ITEM_CLASS}
                onClick={() => {
                  if (action.value === ADD_REMOTE_ACTION) {
                    setView('hosts')
                    return
                  }
                  onOpenChange(false)
                  flow.onAction(action.value)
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
              </button>
            ))
          )}
        </ActionDrawerContent>
      </ActionDrawer>

      <ServerDirPicker
        source={remoteTarget ? flow.remoteDirSource(remoteTarget.host.id) : undefined}
        open={remoteTarget !== null}
        onOpenChange={(next) => {
          if (!next) setRemoteTarget(null)
        }}
        onPick={(path) => {
          const target = remoteTarget
          setRemoteTarget(null)
          if (target) flow.addRemoteWorkspace(target.host.id, path)
        }}
        title={remoteTarget ? `${remoteTarget.label} · ${tr('选择远端目录')}` : tr('选择远端目录')}
        description={tr('选中的目录会作为这个远端工作区的根，项目名默认取目录名。')}
      />

      {flow.dialogs}
    </>
  )
}
