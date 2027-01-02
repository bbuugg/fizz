/**
 * 会话输入框草稿的本地存档（localStorage）。
 *
 * ## 为什么按「会话」存，而不是按标签 key
 *
 * 草稿要在**刷新之后**读得回来，所以键必须跨刷新稳定 —— 那是会话 id（地址），不是标签 key
 * （标签 key 是运行期身份，刷新后是新的）。新对话在打开时预分配最终 UUID，首次发送
 * 不改变正文地址。只有带工作区标记的本地 UUID 需要恢复。
 *
 * 键直接拼在 localStorage 的 key 上（一个会话一条），刷新后按同一个键读回，
 * 不需要维护一份索引或整份 JSON。
 *
 * ## 失败一律静默
 *
 * localStorage 可能被隐私模式禁用、也可能配额满。任何异常都只放弃落盘，内存里的草稿
 * 不受影响 —— 与 `assistant-history.ts` / 其他客户端偏好的口径一致。
 */

import { isLocalConversationId } from '@fizz/workspace/conversation-types'

const PREFIX = 'fizz.agent.chat.draft.v1:'
const WORKSPACE_PREFIX = 'fizz.agent.chat.draftWorkspace.v1:'
const draftWorkspaces = new Map<string, string | null>()
/** 只登记尚未落盘的写入，让侧栏关闭草稿等外部清理也能撤销定时器。 */
const pendingDraftWrites = new Map<string, Set<() => void>>()

/** 草稿地址随机生成，不含运行期标签 key；刷新后按地址恢复正文与目标工作区。 */
export function storedNewChatDrafts(): string[] {
  const scopes: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(PREFIX)) continue
      const scope = key.slice(PREFIX.length)
      if (isLocalConversationId(scope) && localStorage.getItem(WORKSPACE_PREFIX + scope) !== null && localStorage.getItem(key)) scopes.push(scope)
    }
  } catch { /* 存储禁用时只使用内存。 */ }
  return scopes
}

/** 绑定只注销本地会话标志；输入框可能已经写入下一条消息，不能清正文或撤销写入。 */
export function markChatPersisted(key: string): void {
  draftWorkspaces.delete(key)
  try { localStorage.removeItem(WORKSPACE_PREFIX + key) } catch { /* 存储禁用 */ }
}

export function saveDraftWorkspace(scope: string, workspaceId: string | null): void {
  draftWorkspaces.set(scope, workspaceId)
  // 空白标签不造孤儿元数据；首次写正文时再一起落盘。
  try {
    if (loadChatDraft(scope)) localStorage.setItem(WORKSPACE_PREFIX + scope, JSON.stringify(workspaceId))
  } catch { /* 同上 */ }
}

export function loadDraftWorkspace(scope: string, fallback: string | null): string | null {
  try {
    const raw = localStorage.getItem(WORKSPACE_PREFIX + scope)
    if (raw === null) return fallback
    const value: unknown = JSON.parse(raw)
    return value === null || typeof value === 'string' ? value : fallback
  } catch { return fallback }
}

/**
 * 单条草稿的字符上限。超过就不落盘并清掉旧值：宁可刷新后没有草稿，也不要把一份
 * 已经过时的旧草稿当成用户刚写的内容恢复出来。
 */
const MAX_CHARS = 256_000

function storageKey(key: string): string {
  return `${PREFIX}${key}`
}

/** 读这个标签的草稿；没有 / 读失败返回 `null`（与「存过但内容为空」区分开） */
export function loadChatDraft(key: string): string | null {
  if (!key) return null
  try {
    return localStorage.getItem(storageKey(key))
  } catch {
    return null
  }
}

/** 写草稿；内容为空 = 删掉这条，不在 localStorage 里留空串 */
export function saveChatDraft(key: string, text: string): void {
  if (!key) return
  try {
    if (!text) {
      localStorage.removeItem(storageKey(key))
      localStorage.removeItem(WORKSPACE_PREFIX + key)
      return
    }
    if (text.length > MAX_CHARS) {
      localStorage.removeItem(storageKey(key))
      localStorage.removeItem(WORKSPACE_PREFIX + key)
      return
    }
    localStorage.setItem(storageKey(key), text)
    if (draftWorkspaces.has(key)) localStorage.setItem(WORKSPACE_PREFIX + key, JSON.stringify(draftWorkspaces.get(key)))
  } catch {
    // 配额满 / storage 被禁：只保留内存里的草稿
  }
}

/** 清掉这个标签的草稿（发送成功 / 手动清空时调；`saveChatDraft(key, '')` 的显式版本） */
export function clearChatDraft(key: string): void {
  if (!key) return
  for (const cancel of pendingDraftWrites.get(key) ?? []) cancel()
  draftWorkspaces.delete(key)
  try {
    localStorage.removeItem(storageKey(key))
    localStorage.removeItem(WORKSPACE_PREFIX + key)
  } catch {
    // 同上：删不掉也不影响当前会话
  }
}

/**
 * 每个输入面板独立合并写盘。首笔起 200ms 固定窗口（不是一直被连打推迟的防抖），
 * 让按键先完成；页面隐藏 / 离开与卸载时 flush，发送清空 / 地址迁移前 cancel。
 * 只延后存储，输入框内存状态仍立即更新。
 */
export function createChatDraftWriter() {
  let pending: { key: string; text: string } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (pending) {
      const writers = pendingDraftWrites.get(pending.key)
      writers?.delete(cancel)
      if (!writers?.size) pendingDraftWrites.delete(pending.key)
    }
    pending = null
  }
  const flush = (): void => {
    const draft = pending
    cancel()
    if (draft) saveChatDraft(draft.key, draft.text)
  }
  return {
    schedule(key: string, text: string): void {
      if (!key) return
      if (pending && pending.key !== key) flush()
      pending = { key, text }
      let writers = pendingDraftWrites.get(key)
      if (!writers) pendingDraftWrites.set(key, writers = new Set())
      writers.add(cancel)
      timer ??= setTimeout(flush, 200)
    },
    flush,
    cancel,
  }
}

/**
 * 这一轮的草稿该不该收：把提交时的正文和输入框**当前**的值比一次。
 *
 * ## 两边都要 trim
 *
 * 提交出去的是 trim 过的正文，而输入框里留着的往往还带**尾随空格 / 换行** ——
 * 敲完顺手回车、粘贴的文本自带结尾换行、输入法上屏再补一记空格，都会留下尾巴。
 * 早先这里拿「原文 === trim 后的正文」直接比，于是这些情况一律被判成「用户又改过」，
 * 草稿就**不收**：消息明明发出去了，输入框里却还留着那一份（用户报的「有时候消息
 * 发出去了消息框没清空」）。
 *
 * 真正要守的语义只有一条：**用户在提交之后又敲了实际内容就别抹掉**。只差空白不算。
 */
export function shouldClearChatDraft(current: string, submitted: string): boolean {
  return current.trim() === submitted.trim()
}
