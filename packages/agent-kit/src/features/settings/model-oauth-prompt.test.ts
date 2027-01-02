/** 防回归：OAuth 输入不能提交外层模型配置表单，且输入法确认不能误提交验证码。 */
import { describe, expect, it, vi } from 'vitest'
import { handleModelOAuthPromptKeyDown, submitModelOAuthPrompt } from './model-oauth-prompt'

function keyEvent(key = 'Enter', isComposing = false, keyCode = 13) {
  return { key, nativeEvent: { isComposing, keyCode }, preventDefault: vi.fn(), stopPropagation: vi.fn() }
}

describe('OAuth 提交隔离', () => {
  it('按钮提交只处理当前提示并阻止外层事件', () => {
    const event = keyEvent()
    const submit = vi.fn()
    submitModelOAuthPrompt(event, submit)
    expect(submit).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
  })

  it('Enter 提交一次并阻止外层隐式提交', () => {
    const event = keyEvent()
    const submit = vi.fn()
    handleModelOAuthPromptKeyDown(event, submit)
    expect(submit).toHaveBeenCalledOnce()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
  })

  it('组合输入的 Enter 只确认候选，不提交', () => {
    const event = keyEvent('Enter', true)
    const submit = vi.fn()
    handleModelOAuthPromptKeyDown(event, submit)
    expect(submit).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('Safari 的 keyCode 229 不误提交', () => {
    const event = keyEvent('Enter', false, 229)
    const submit = vi.fn()
    handleModelOAuthPromptKeyDown(event, submit)
    expect(submit).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('不干扰其他按键', () => {
    const event = keyEvent('a', false, 65)
    const submit = vi.fn()
    handleModelOAuthPromptKeyDown(event, submit)
    expect(submit).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
  })
})
