/** 本地会话从打开时就使用最终 UUID，不读取或迁移旧草稿。 */
import { isLocalConversationId } from '@fizz/workspace/conversation-types'
import type { ConversationSession } from './types'

function newId(): string {
  const crypto = globalThis.crypto
  if (crypto?.randomUUID) return crypto.randomUUID()
  // 自托管 HTTP 也有 getRandomValues；无 Web Crypto 的旧壳只用随机数生成非凭据标识。
  const bytes = new Uint8Array(16)
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function localConversationId(scope?: string): string {
  return scope && isLocalConversationId(scope) ? scope : newId()
}

const PREFIX = 'fizz.agent.localConversation.v1:'
type LocalSettings = Pick<ConversationSession, 'workspaceId' | 'settings' | 'acp'>

export function loadLocalSettings(id: string): LocalSettings | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null')
    if (!value || !(typeof value.workspaceId === 'string' || value.workspaceId === null)) return
    const settings = value.settings
    if (!Array.isArray(settings?.mcpServerIds) || !settings.mcpServerIds.every((x: unknown) => typeof x === 'string')) return
    if (settings.chatTarget && !['builtin', 'acp'].includes(settings.chatTarget.backend)) return
    const saved = value.acp
    const acp = saved && saved.agentId === settings.chatTarget?.configId && settings.chatTarget?.backend === 'acp'
      ? { ...saved, needsProbe: true, loading: false, error: null, modes: null, thoughtLevel: null, options: [] }
      : null
    return { workspaceId: value.workspaceId, settings, acp }
  } catch { return undefined }
}

/** 只存配置，排除 loading、探针结果、错误信息和进程现场。 */
export function syncLocalSettings(current: Record<string, ConversationSession>, previous: Record<string, ConversationSession>): void {
  if (current === previous) return
  try {
    for (const [key, draft] of Object.entries(current)) {
      const old = previous[key]
      if (old?.settings === draft.settings && old.workspaceId === draft.workspaceId && old.acp === draft.acp) continue
      const { workspaceId, settings, acp } = draft
      const choices = acp && {
        agentId: acp.agentId, modelId: acp.modelId, mode: acp.mode, thought: acp.thought,
        optionValues: acp.optionValues, permissionMode: acp.permissionMode,
      }
      localStorage.setItem(PREFIX + draft.sessionId, JSON.stringify({ workspaceId, settings, acp: choices }))
    }
    for (const [key, draft] of Object.entries(previous)) {
      if (!current[key]) localStorage.removeItem(PREFIX + draft.sessionId)
    }
  } catch { /* 禁用存储或配额不足不影响当前会话。 */ }
}
