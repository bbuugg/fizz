/**
 * 「从此签出」弹窗：会话分叉的入口 —— 只是 `BranchTargetDialog` 的薄壳，把「选哪个工作区」
 * 那份共用交互（当前工作区分叉 / 新建 worktree 并签出）交给它，这里只提供文案与提交动作。
 *
 * 提交走 store 的 `forkConversation`：历史复制一份、原会话不动；worktree 模式下先建
 * `<项目>/.worktree/<标识>` 再挂进去（细节见 `BranchTargetDialog` 文件头）。
 */
import { BranchTargetDialog } from '@fizz/agent-kit/features/chat/BranchTargetDialog'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function ForkDialog({
  app,
  conversationId,
  messageId,
  open,
  onOpenChange
}: {
  app: AgentApp
  /** 侧栏显式指定来源；消息面板默认使用自身会话作用域。 */
  conversationId?: string
  /** 签出终点（含该条）；不传 = 整条会话。 */
  messageId?: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  return (
    <BranchTargetDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('从此签出')}
      description={t('复制当前会话历史（或截至所选消息），创建独立分支；原会话不受影响。')}
      confirmLabel={t('签出')}
      busyLabel={t('签出中…')}
      onSubmit={async (target) => {
        await app.forkConversation(messageId ?? undefined, target, conversationId)
      }}
    />
  )
}
