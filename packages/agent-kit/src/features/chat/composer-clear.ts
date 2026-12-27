/** 清空草稿是一项完整操作：正文、附件与编辑起点一起回收，不能只清正文。 */
export function clearComposerDraft(actions: {
  clearContent: () => void
  clearAttachments?: () => void
  cancelEdit?: () => void
}): void {
  actions.clearContent()
  actions.clearAttachments?.()
  actions.cancelEdit?.()
}
