/**
 * 新对话内容创建会话时的来源记号。
 *
 * 这是一次性的创建来源，不是标签布局状态：它只让会话功能在建会话完成后找回发起
 * 创建的那颗标签，避免把后来打开的新对话内容误认成来源。
 *
 * ## 写完记号**立刻**原地绑定，不要等「当前会话变成它」再对齐
 *
 * 建会话是异步的（ACP 要起进程），等待期间用户可能切去别的标签 —— 那一刻
 * `newConversation` 故意不抢焦点（见 conversation-manage.ts 的「迟到结果只并入清单」），
 * 于是也不会有「当前会话变化」把这条记号交给 `alignConversationTab`。记账留到之后，
 * 用户从侧栏点开这条会话时 `openConversationTab` 会先新开一颗标签，对齐再因
 * 「已经有标签」早退（conversation-tabs.ts 的 `alignConversationTab` 第一句）——
 * 结果就是草稿标签变孤儿、同一条会话多出一颗标签。所以这里当场改指向：
 * `bindConversationTab` 只 emit 不 focus，用户在别的标签上看不会被打断。
 */
import { bindConversationTab } from './conversation-tabs'

const pending = new Map<string, string | null>()

export function markNewConversation(conversationId: string, tabKey: string | null): void {
  /**
   * 来源标签还开着且仍是草稿 → 当场绑（`bound`）。`already-open`（这条会话已经有标签）
   * 也直接返回：对齐本来就会早退。只有 `no-source`（来源标签已关 / 已被别的会话占用）
   * 落到下面的记号，由原本的对齐逻辑兜底。
   */
  if (tabKey && bindConversationTab(conversationId, tabKey) !== 'no-source') return
  pending.set(conversationId, tabKey)
}
export function consumeNewConversation(
  conversationId: string
): { tabKey: string | null } | null {
  const tabKey = pending.get(conversationId)
  if (tabKey === undefined) return null
  pending.delete(conversationId)
  return { tabKey }
}
