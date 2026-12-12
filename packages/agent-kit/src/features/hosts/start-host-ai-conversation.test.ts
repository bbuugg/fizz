/** 防回归：SSH 主机发起的 AI 对话必须走普通工作区选择和新对话标签流程。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'

const selectNewWorkspace = vi.hoisted(() => vi.fn())
vi.mock('@fizz/agent-kit/features/chat/select-new-workspace', () => ({ selectNewWorkspace }))

import { startHostAiConversation } from './start-host-ai-conversation'

describe('startHostAiConversation', () => {
  it('选择新建的远端工作区并打开普通草稿会话', () => {
    const app = {} as AgentApp
    const workspace = { id: 'remote-workspace' } as AgentWorkspace

    startHostAiConversation(app, workspace)

    expect(selectNewWorkspace).toHaveBeenCalledWith(app, workspace)
  })
})
