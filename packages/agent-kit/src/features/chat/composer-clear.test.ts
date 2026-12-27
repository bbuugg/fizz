/** 防回归：双 Esc 清空正文和附件时必须同时退出编辑态，不能留下旧消息重发起点。 */
import { describe, expect, it, vi } from 'vitest'
import { clearComposerDraft } from './composer-clear'

describe('clearComposerDraft', () => {
  it('清空草稿时同时取消编辑，正文已经为空也照常取消', () => {
    let text = ''
    let editing: string | null = 'message-1'
    const clearAttachments = vi.fn()
    clearComposerDraft({
      clearContent: () => { text = '' },
      clearAttachments,
      cancelEdit: () => { editing = null }
    })
    expect(text).toBe('')
    expect(editing).toBeNull()
    expect(clearAttachments).toHaveBeenCalledOnce()
  })

  it('普通草稿没有编辑回调或附件也可以清空', () => {
    let text = 'draft'
    clearComposerDraft({ clearContent: () => { text = '' } })
    expect(text).toBe('')
  })
})
