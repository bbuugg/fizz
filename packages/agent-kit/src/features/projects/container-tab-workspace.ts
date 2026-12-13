/** 容器门按标签自己的会话 / 草稿归属判定，不借用全局焦点工作区。 */
export function containerWorkspaceOfTab(
  conversationId: string | null | undefined,
  conversations: ReadonlyArray<{ id: string; workspaceId: string }>,
  draftWorkspaceId: string | null | undefined,
): string | null {
  if (conversationId === null) return draftWorkspaceId ?? null
  return conversationId
    ? (conversations.find((conversation) => conversation.id === conversationId)?.workspaceId ?? null)
    : null
}
