/**
 * 「管理工作区」里的完整移除确认内容；常规页改用就地二次点击，但保留同样的影响说明与目录删除选项。
 *
 * 管理清单中仍保留完整确认内容：
 * 删工作区会带走**整棵 worktree 子树**和它们的定时任务，破坏面比删单个条目大得多。所以
 * 这里用完整确认页把「连带动什么、什么不会动」写清楚，而不是只让按钮变个色。
 *
 * **会话不再删**（`domain.deleteWorkspace` 只是打 `removedAt` 把它移出列表）：会话文件
 * 就写在项目目录里，以前连文件一起删，用户「移除再重新加回来」等于把聊天记录全丢了。
 * 现在重新登记同一个目录，`addWorkspace` 会命中既有记录、清掉标记，会话原样回来 ——
 * 文案必须如实这么说，否则用户不敢点。
 *
 * 对 worktree 项目多一个「同时删除 git worktree」复选：默认不勾（只移出列表，磁盘不动），
 * 勾上则服务端跑 `git worktree remove --force` 把 `<项目>/.worktree/<标识>` 目录删掉。
 * 分支不删 —— 改动提交还找得回来，用户后悔了能重新挂上。这种**目录真的没了**的情况走
 * `purgeWorkspace` 真删，会话也随之消失（留着也打不开）。
 */
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { WorkspaceSettingsPage, type WorkspaceSettingsPageProps } from './WorkspaceSettingsPage'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { WorkspaceDeleteInput } from '@fizz/workspace'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function WorkspaceRemovePage({
  workspace,
  onCancel,
  onConfirm,
  onBusyChange
}: WorkspaceSettingsPageProps & {
  /** 待移除的工作区；null = 关着 */
  workspace: AgentWorkspace | null
  onCancel: () => void
  onConfirm: (workspace: AgentWorkspace, options: WorkspaceDeleteInput) => void | Promise<boolean | void>
}) {
  const tr = useT()
  const [deleteWorktree, setDeleteWorktree] = useState(false)
  const [busy, setBusy] = useState(false)

  // 勾选状态随弹窗一起归零（在关闭/确认的回调里重置，而不是靠 effect 同步：
  // 上一条勾了「删目录」，下一条普通项目不能继承这个危险意图）
  const close = (): void => {
    if (busy) return
    setDeleteWorktree(false)
    onCancel()
  }

  // 只有 worktree 项目才谈得上删 git worktree 目录；普通项目勾了服务端也会拒
  const canDeleteWorktree = !!workspace?.isWorktree

  return (
    <WorkspaceSettingsPage
      busy={busy}
      onBusyChange={onBusyChange}
      title={tr('移除工作区？')}
      description={tr('「{name}」会从列表里移除，会话都留着 —— 把同一个目录重新加回来就能看到。它下面的 worktree 工作区会一起移出列表，定时任务会一起清掉；{files}', {
        name: workspace?.name ?? '',
        files: canDeleteWorktree ? tr('磁盘上的文件默认不会动。') : tr('磁盘上的文件不会动。')
      })}
      actions={
        <>
          <Button data-dialog-dismiss="" autoFocus size="sm" variant="ghost" disabled={busy} onClick={close}>
            {tr('取消')}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy || !workspace}
            onClick={async () => {
              if (!workspace || busy) return
              setBusy(true)
              try {
                const ok = await onConfirm(workspace, { deleteWorktree })
                if (ok !== false) setDeleteWorktree(false)
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy && <Loader2 className="size-3.5 animate-spin" />}
            {tr('移除')}
          </Button>
        </>
      }
    >
        {canDeleteWorktree && (
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/70 px-3 py-2 text-xs">
            <Checkbox
              checked={deleteWorktree}
              disabled={busy}
              onCheckedChange={(checked) => setDeleteWorktree(checked === true)}
              className="mt-0.5"
            />
            <span>
              <span className="block font-medium">{tr('同时删除 git worktree')}</span>
              <span className="block text-muted-foreground">
                {tr('连目录一起删掉（{path}），未提交的改动会丢；分支保留。这个 worktree 的会话也会一起删掉 —— 目录没了就再也打不开。', {
                  path: workspace?.path ?? ''
                })}
              </span>
            </span>
          </label>
        )}

    </WorkspaceSettingsPage>
  )
}
