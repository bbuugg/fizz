/** 管理工作区页的新建入口；弹窗开时才挂载表单，忙碌状态仍归管理页统一协调。 */
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@fizz/ui/dialog'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { NewWorktreePage } from './NewWorktreePage'
import type { WorkspaceSettingsPageProps } from './WorkspaceSettingsPage'

export function NewWorktreeDialog({ app, workspace, disabled = false, onCreated, onBusyChange }: WorkspaceSettingsPageProps & {
  app: AgentApp
  workspace: AgentWorkspace | null
  disabled?: boolean
  onCreated?: (workspace: AgentWorkspace) => void
}) {
  const tr = useT()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    onBusyChange?.(busy)
    return () => onBusyChange?.(false)
  }, [busy, onBusyChange])

  return (
    <Dialog open={open} onOpenChange={(value) => {
      if (busy || (value && (disabled || !workspace))) return
      setOpen(value)
    }}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" disabled={disabled || busy || !workspace}>
          <Plus aria-hidden className="size-3.5" />
          {tr('新建工作区')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto overscroll-contain sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader className="pr-8">
          <DialogTitle>{tr('新建工作区')}</DialogTitle>
          <DialogDescription className="sr-only">{workspace?.name}</DialogDescription>
        </DialogHeader>
        {open && workspace && (
          <NewWorktreePage
            app={app} workspace={workspace} onBusyChange={setBusy}
            onCreated={(created) => {
              setOpen(false)
              onCreated?.(created)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
