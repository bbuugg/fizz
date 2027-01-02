/**
 * 手机版会话列表用的项目级 git 事实（分支名 / 分离头指针 / 非仓库）。
 *
 * 口径与桌面侧栏 `AgentSidebar` 一致（`workspace-git-line.ts`）：每个本地项目只发一次
 * `git status`，在源代码管理里换分支 / 一轮对话结束 / 窗口回到前台时失效重查。
 * 会话行第三行由 `conversationRowMeta` 先取分支，再回落到模型名。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GitStatus } from '@fizz/workspace/git'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { WorkspaceGitInfo } from '@fizz/agent-kit/features/chat/workspace-git-line'
import { subscribeWorkspaceGitChanged } from '@fizz/agent-kit/shared/lib/workspace-git-changed'
import {
  initStateClient,
  subscribeServerEvent,
  useStateValue
} from '@fizz/agent-kit/shared/lib/state-ws'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'

export function useWorkspaceGitInfos(app: AgentApp): Map<string, WorkspaceGitInfo> {
  const git = useStateValue<GitStatus>('git', { available: true })
  const [gitInfos, setGitInfos] = useState<Map<string, WorkspaceGitInfo>>(() => new Map())
  const branchRequests = useRef<Set<string>>(new Set())
  const gitRequestSeq = useRef<Map<string, number>>(new Map())
  const [gitFactsRevision, setGitFactsRevision] = useState(0)

  const refreshGitFacts = useCallback((workspaceId: string): void => {
    branchRequests.current.delete(workspaceId)
    gitRequestSeq.current.set(
      workspaceId,
      (gitRequestSeq.current.get(workspaceId) ?? 0) + 1
    )
    setGitFactsRevision((value) => value + 1)
  }, [])

  useEffect(() => subscribeWorkspaceGitChanged(refreshGitFacts), [refreshGitFacts])

  useEffect(() => {
    initStateClient()
    return subscribeServerEvent((event) => {
      if (event.type !== 'conversation:finished') return
      const workspaceId = useAgentStore
        .getState()
        .conversations.find((item) => item.id === event.conversationId)?.workspaceId
      if (workspaceId) refreshGitFacts(workspaceId)
    })
  }, [refreshGitFacts])

  useEffect(() => {
    const wake = (): void => {
      if (document.visibilityState !== 'visible') return
      const state = useAgentStore.getState()
      const workspaceId = state.conversations.find(
        (item) => item.id === state.activeConversationId
      )?.workspaceId
      if (workspaceId) refreshGitFacts(workspaceId)
    }
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [refreshGitFacts])

  useEffect(() => {
    if (!git.available) return
    const used = new Set(app.conversations.map((item) => item.workspaceId))
    for (const workspace of app.workspaces) {
      if (!used.has(workspace.id)) continue
      if (!workspace.path || workspace.remote || workspace.container || workspace.dirMissing)
        continue
      if (branchRequests.current.has(workspace.id)) continue
      branchRequests.current.add(workspace.id)
      const seq = (gitRequestSeq.current.get(workspace.id) ?? 0) + 1
      gitRequestSeq.current.set(workspace.id, seq)
      void app
        .gitStatus(workspace.id)
        .then((status) => {
          if (gitRequestSeq.current.get(workspace.id) !== seq) return
          const info: WorkspaceGitInfo = status.isRepo
            ? status.branch
              ? { kind: 'branch', name: status.branch }
              : { kind: 'detached' }
            : { kind: 'not-repo' }
          setGitInfos((prev) => new Map(prev).set(workspace.id, info))
        })
        .catch(() => {
          /* 读不到（目录刚被移走等）：这一格留空 */
        })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- app 每帧新对象，只认清单 / git 可用性 / 重跑开关
  }, [app.workspaces, app.conversations, git.available, gitFactsRevision])

  return gitInfos
}
