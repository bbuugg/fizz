/** 会话正文检索的显式任务协议：登记确认解决「取消先于任务到达」竞态，兼容不转发 signal 的 IPC。 */
import { API_ROUTES } from '@fizz/contracts/api'
import type { ConversationSearchHit, ConversationSearchInput } from '@fizz/workspace'

type Request = <T>(path: string, init?: RequestInit) => Promise<T>
export async function searchConversations(request: Request, keyword: string, limit?: number, signal?: AbortSignal): Promise<ConversationSearchHit[]> {
  signal?.throwIfAborted()
  const query = keyword.trim()
  if (!query) return []
  // 自托管 HTTP 页面可能没有 randomUUID；这里只是任务身份，不是鉴权凭据。
  const unique = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const id = `conversation-search:${unique}`
  let registered = false
  let completed = false
  let canceling: Promise<unknown> | undefined
  const cancel = (): Promise<unknown> | undefined => {
    if (!registered) return
    return canceling ??= request(API_ROUTES.backgroundTaskCancel.replace(':id', encodeURIComponent(id)), { method: 'POST' }).catch(() => {})
  }
  const onAbort = (): void => { void cancel() }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const input: ConversationSearchInput = { id, keyword: query, ...(limit === undefined ? {} : { limit }) }
    // 不把 signal 传给登记请求：即使用户已经改词，也必须等确认后才能可靠取消这条任务。
    await request(API_ROUTES.conversationSearch, { method: 'POST', body: JSON.stringify(input) })
    registered = true
    if (signal?.aborted) {
      await cancel()
      signal.throwIfAborted()
    }
    const params = new URLSearchParams({ taskId: id })
    const hits = await request<ConversationSearchHit[]>(`${API_ROUTES.conversationSearch}?${params}`)
    signal?.throwIfAborted()
    completed = true
    return hits
  } finally {
    // 等待失败 / 中途取消也必须收场；同源 HTTP 断开本身不代表用户取消。
    if (registered) {
      if (!completed) await cancel()
      await request(API_ROUTES.backgroundTask.replace(':id', encodeURIComponent(id)), { method: 'DELETE' }).catch(() => {})
    }
    signal?.removeEventListener('abort', onAbort)
  }
}
