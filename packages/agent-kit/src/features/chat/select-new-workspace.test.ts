// 防止新建 / 登记工作区后选中时顺手打开该工作区的旧会话：
// selectWorkspace 默认 openNewest=true，与紧随其后的 openConversation(null) 两步竞速。
// 同时钉住「要开新对话标签」：只退空态时主区域可能还停在文件 / 终端标签上。
import { describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'

const tabs = vi.hoisted(() => ({ openNewConversationTab: vi.fn() }))
vi.mock('./conversation-tabs', () => ({ openNewConversationTab: tabs.openNewConversationTab }))

import { selectNewWorkspace } from './select-new-workspace'

describe('selectNewWorkspace', () => {
  it('选中工作区时关掉 openNewest，再回到空会话', () => {
    const app = {
      selectWorkspace: vi.fn(),
      openConversation: vi.fn().mockResolvedValue(undefined),
    } as unknown as AgentApp
    const workspace = { id: 'ws-new' } as AgentWorkspace

    selectNewWorkspace(app, workspace)

    expect(app.selectWorkspace).toHaveBeenCalledWith('ws-new', false)
    expect(app.openConversation).toHaveBeenCalledWith(null)
  })

  it('顺手开一颗新对话标签（主区域可能停在别的标签上）', () => {
    const app = {
      selectWorkspace: vi.fn(),
      openConversation: vi.fn().mockResolvedValue(undefined),
    } as unknown as AgentApp
    tabs.openNewConversationTab.mockClear()

    selectNewWorkspace(app, { id: 'ws-new' } as AgentWorkspace)

    expect(tabs.openNewConversationTab).toHaveBeenCalledTimes(1)
  })
})
