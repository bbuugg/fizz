/** ACP 配置的会话视图。默认控制当前回合；传入模型选择器正在展示的 agent 时编辑下一轮。 */
import type { AcpPermissionMode } from '@fizz/acp/session-types'
import type { AgentStore } from './stores/agent-store'
import type { ChatTarget, DraftAcpState } from './stores/slices/conversation/types'
import { itemById } from './list-index'
import { draftAcpPermissionMode } from './permission'

export type SessionAcpSource = Pick<AgentStore,
  'conversations' | 'runningConversations' | 'setAcpAgentMode' | 'setAcpThoughtLevel' | 'setAcpConfigOption'
> & {
  sessionId: string | null
  activeConversationId: string | null
  chatTarget: ChatTarget | null
  draftAcp: DraftAcpState | null
  streaming: boolean
  creatingConversation: boolean
  acpConfigLoading: boolean
  acpConfigError: string | null
  probeDraftAcp: (agentId: string, modelId?: string) => Promise<void>
  setDraftAcpMode: (value: string) => void
  setDraftAcpThought: (value: string) => void
  setDraftAcpOption: (configId: string, value: string | boolean) => void
  setDraftAcpPermissionMode: (value: AcpPermissionMode) => void
  setAcpPermissionMode: (value: AcpPermissionMode) => void
}

export function sessionAcp(app: SessionAcpSource, pickerAgentId?: string) {
  const id = app.activeConversationId
  const bound = id ? itemById(app.conversations, id) : undefined
  const target = app.chatTarget?.backend === 'acp' ? app.chatTarget : undefined
  const current = bound?.backend === 'acp' ? bound : undefined
  const picker = pickerAgentId !== undefined
  const pending = !!id && !bound
  const agentId = picker ? pickerAgentId : id ? current?.configId : target?.configId
  const selected = !!agentId && target?.configId === agentId
  const staged = !pending && (picker || !id) && selected && app.draftAcp?.agentId === agentId &&
    app.draftAcp?.modelId === target?.modelId ? app.draftAcp : null
  // 运行中的选择器只能写下一轮；当前回合的模式和权限仍然即时生效。
  const running = !!id && (app.streaming || !!app.runningConversations?.[id])
  const live = current && current.configId === agentId && (!picker || (!running && !staged)) ? current : undefined
  const needsProbe = !pending && !live && selected && (!staged || !!staged.needsProbe)
  const modelId = live ? live.modelId : target?.modelId
  const advertised = live ? live.acpModes : staged?.modes
  const modes = advertised?.configId ? advertised : null
  const thought = (live ? live.acpThoughtLevel : staged?.thoughtLevel) ?? null
  const options = (live ? live.acpOptions?.options : staged?.options) ?? []
  const modeValue = staged?.mode && modes?.available.some((m) => m.id === staged.mode) ? staged.mode : modes?.current ?? null
  const thoughtValue = staged?.thought && thought?.options.some((o) => o.value === staged.thought) ? staged.thought : thought?.current ?? null
  const loading = !!(live ? app.acpConfigLoading : staged?.loading)
  const error = (live ? app.acpConfigError : staged?.error) ?? null
  const disabled = loading || pending || needsProbe || (!id && !!app.creatingConversation)
  const permission = current ? current.acpPermissionMode : !id && target?.configId
    ? draftAcpPermissionMode(target.configId, app.draftAcp) : undefined
  const available = !!current || (!id && !!target?.configId)
  const normalizedPermission: AcpPermissionMode | null = !available ? null : permission === 'allow' ? 'allow' : 'confirm'
  const key = JSON.stringify([app.sessionId ?? id, agentId, modelId, modes?.configId, modes?.available.map((m) => m.id)])

  return {
    key, agentId, modes, thought, options, modeValue, thoughtValue, values: staged?.optionValues,
    loading, error, disabled, needsProbe,
    probe: needsProbe && agentId ? () => app.probeDraftAcp(agentId, modelId) : undefined,
    permission: normalizedPermission,
    setPermission(value: 'allow' | 'confirm') {
      if (current) app.setAcpPermissionMode(value)
      else if (available) app.setDraftAcpPermissionMode(value)
    },
    async setMode(value: string) {
      if (disabled || !agentId) return { ok: false }
      if (live) return app.setAcpAgentMode(agentId, live.id, value)
      if (!staged) return { ok: false }
      app.setDraftAcpMode(value)
      return { ok: true }
    },
    async setThought(value: string) {
      if (disabled || !agentId) return { ok: false }
      if (live) return app.setAcpThoughtLevel(agentId, live.id, value)
      if (!staged) return { ok: false }
      app.setDraftAcpThought(value)
      return { ok: true }
    },
    async setOption(configId: string, value: string | boolean) {
      if (disabled || !agentId) return { ok: false }
      if (live) return app.setAcpConfigOption(agentId, live.id, configId, value)
      if (!staged) return { ok: false }
      app.setDraftAcpOption(configId, value)
      return { ok: true }
    },
  }
}
