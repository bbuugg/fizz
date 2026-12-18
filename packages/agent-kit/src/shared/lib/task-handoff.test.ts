/**
 * 防回归：交给 Agent 的后台任务结果要带任务名、终态和正文（或失败原因），不能是空消息。
 */
import { describe, expect, it } from 'vitest'
import { taskHandoffPrompt } from './task-handoff'

describe('taskHandoffPrompt', () => {
  it('带任务名、状态和结果正文', () => {
    const text = taskHandoffPrompt(
      { title: 'npm test', status: 'done' },
      '  12 passed\n'
    )
    expect(text).toContain('任务：npm test')
    expect(text).toContain('状态：已完成')
    expect(text).toContain('结果：\n12 passed')
  })

  it('没有正文时带上失败原因', () => {
    const text = taskHandoffPrompt(
      { title: '构建', status: 'failed', error: '[hard timeout] 超过硬上限' },
      '   '
    )
    expect(text).toContain('状态：失败')
    expect(text).toContain('错误：[hard timeout] 超过硬上限')
  })

  it('既无正文也无错误时明确说明没有输出', () => {
    const text = taskHandoffPrompt({ title: '空命令', status: 'canceled' })
    expect(text).toContain('状态：已取消')
    expect(text).toContain('没有捕获到输出')
  })
})
