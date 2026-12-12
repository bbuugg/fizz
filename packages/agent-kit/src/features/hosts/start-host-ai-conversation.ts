import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import { selectNewWorkspace } from '@fizz/agent-kit/features/chat/select-new-workspace'

/** Select the remote workspace and start a regular empty conversation there. */
export function startHostAiConversation(app: AgentApp, workspace: AgentWorkspace): void {
  selectNewWorkspace(app, workspace)
}
