/**
 * 新建 worktree 表单内容；由管理工作区页的弹窗承载，关闭后卸载，下次打开重新读取分支。
 *
 * 从「项目设置 → 工作区 → 管理工作区 → 新建工作区」打开：在**当前项目**下按某个分支拉一个 git worktree，
 * 目录固定落在 `<项目目录>/.worktree/<标识>`，创建后登记为同一项目的独立工作区。
 * 展示名沿用当前项目名；工作区由目录标识与分支区分，不再单独配置项目名。
 *
 * 与流程节点的工作区（`.fizz/`）是两码事：这个只是给人在浏览器里开一个独立工作树的
 * 普通项目。
 */
import { useEffect, useState, type ReactNode } from 'react'
import { GitBranch, Loader2 } from 'lucide-react'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import { WORKTREE_IDENTIFIER_RE } from '@fizz/contracts/agent-api'
import { Button } from '@fizz/ui/button'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { WorkspaceSettingsPage, type WorkspaceSettingsPageProps } from './WorkspaceSettingsPage'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

/** 「用仓库当前分支」的哨兵值（Radix Select 不接受空字符串做 value） */
const HEAD_SENTINEL = '__head__'

export function NewWorktreePage({
  app,
  workspace,
  onCreated,
  onBusyChange
}: WorkspaceSettingsPageProps & {
  app: AgentApp
  workspace: AgentWorkspace | null
  onCreated?: (workspace: AgentWorkspace) => void
}): ReactNode {
  const [identifier, setIdentifier] = useState('')
  /** 选中的基线分支；空串 = 仓库当前分支（服务端回落 HEAD） */
  const [baseBranch, setBaseBranch] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const tr = useT()
  const [loadingBranches, setLoadingBranches] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!workspace) return
    setIdentifier('')
    setBaseBranch('')
    setBranches([])
    setBusy(false)
    setError(null)
    // 清掉上一次操作留下的全局错误，免得弹窗一开就顶着一句无关的旧报错
    app.clearError()
    setLoadingBranches(true)
    let cancelled = false
    void app
      .gitBranches(workspace.id)
      .then((res) => {
        if (cancelled) return
        setBranches(res.branches)
        setBaseBranch(res.current ?? '')
      })
      .catch((err) => {
        // 拉不到分支不拦着提交：服务端会再判一次基线分支是否存在，真不行它给一句人话
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoadingBranches(false)
      })
    return () => {
      cancelled = true
    }
    // app 每次渲染都是新引用，只用项目身份驱动。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace?.id])

  const cleanIdentifier = identifier.trim()
  const identifierValid = WORKTREE_IDENTIFIER_RE.test(cleanIdentifier)

  const submit = async (): Promise<void> => {
    if (!workspace || busy) return
    if (!identifierValid) {
      setError(tr('worktree 标识只能包含字母、数字、-、_、.，且要以字母或数字开头'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await app.createWorktree(workspace.id, {
        identifier: cleanIdentifier,
        name: workspace.name,
        ...(baseBranch ? { baseBranch } : {})
      })
      // 失败时 app.error 里有服务端给的原话，弹窗留着让用户改完重试
      if (created) onCreated?.(created)
    } finally {
      setBusy(false)
    }
  }

  const shownError = error ?? app.error

  return (
    <WorkspaceSettingsPage
      busy={busy}
      onBusyChange={onBusyChange}
      description={tr('在 {name} 下新建工作树，沿用当前项目名。', {
        name: workspace?.name ?? tr('当前项目')
      })}
      actions={
        <>
          <Button disabled={!workspace || busy || !identifierValid} onClick={() => void submit()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <GitBranch className="size-4" />}
            {tr('创建 worktree')}
          </Button>
        </>
      }
    >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-worktree-id">{tr('worktree 标识')}</Label>
            <Input
              variant="muted"
              id="new-worktree-id"
              value={identifier}
              disabled={busy}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={tr('英文标识，如 feature-login')}
            />
            <p className="text-xs text-muted-foreground">
              {tr('目录会建在 {path}/.worktree/{id}，分支名为 worktree/{id}。', {
                path: workspace?.path ?? tr('<项目目录>'),
                id: cleanIdentifier || 'xxx'
              })}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            {/* 读取中把转圈塞进标题行：单独占一行会让下面的字段整体下移一下再回来（高度跳变） */}
            <Label id="new-worktree-branch-label" className="flex items-center gap-1.5">
              {tr('基线分支')}
              {loadingBranches && (
                <Loader2 className="size-3 animate-spin text-muted-foreground" />
              )}
            </Label>
            <Select
              disabled={busy}
              value={baseBranch || HEAD_SENTINEL}
              items={{
                [HEAD_SENTINEL]: tr('仓库当前分支（HEAD）'),
                ...Object.fromEntries(branches.map((branch) => [branch, branch]))
              }}
              onValueChange={(v) => setBaseBranch(v === HEAD_SENTINEL ? '' : v)}
            >
              <SelectTrigger variant="muted" aria-labelledby="new-worktree-branch-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={HEAD_SENTINEL}>{tr('仓库当前分支（HEAD）')}</SelectItem>
                {branches.map((branch) => (
                  <SelectItem key={branch} value={branch}>
                    {branch}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {shownError && <p className="text-xs text-destructive">{shownError}</p>}
        </div>

    </WorkspaceSettingsPage>
  )
}
