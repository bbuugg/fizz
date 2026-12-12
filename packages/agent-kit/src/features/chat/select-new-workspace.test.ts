// 防回归：新工作区只写新标签的草稿，不修改来源草稿的工作区与正文，也不打开旧会话。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'

const tabs = vi.hoisted(() => ({ openNewConversationTab: vi.fn() }))
vi.mock('./conversation-tabs', () => ({ openNewConversationTab: tabs.openNewConversationTab }))

import { selectNewWorkspace } from './select-new-workspace'

describe('selectNewWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tabs.openNewConversationTab.mockReturnValue('chat:new')
  })

  it('只设置新标签的工作区，不能调用来源草稿的 selectWorkspace', () => {
    const app = {
      selectWorkspace: vi.fn(),
      selectDraftWorkspace: vi.fn(),
      openConversation: vi.fn().mockResolvedValue(undefined),
    } as unknown as AgentApp
    const workspace = { id: 'ws-new' } as AgentWorkspace

    selectNewWorkspace(app, workspace)

    expect(app.selectWorkspace).not.toHaveBeenCalled()
    expect(app.selectDraftWorkspace).toHaveBeenCalledWith('chat:new', 'ws-new')
    expect(app.openConversation).toHaveBeenCalledWith(null)
  })

  it('顺手开一颗新对话标签（主区域可能停在别的标签上）', () => {
    const app = {
      selectWorkspace: vi.fn(),
      selectDraftWorkspace: vi.fn(),
      openConversation: vi.fn().mockResolvedValue(undefined),
    } as unknown as AgentApp
    tabs.openNewConversationTab.mockClear()

    selectNewWorkspace(app, { id: 'ws-new' } as AgentWorkspace)

    expect(tabs.openNewConversationTab).toHaveBeenCalledTimes(1)
  })
})
