/**
 * 「交给 Agent 处理」：把一条已结束后台任务的结果拼成一条可读的用户消息。
 *
 * 只做纯文本拼装，方便单测，也让两处面板不必各写一份格式。
 * 结果正文由服务端任务表保存（已截断到合理长度），这里原样带上；
 * 没有结果时退回错误原因 / 明确说明没有输出，避免给模型一条空消息。
 */
import type { BackgroundTaskStatus, BackgroundTaskView } from '@fizz/contracts/agent-api'

const STATUS_TEXT: Record<Exclude<BackgroundTaskStatus, 'running'>, string> = {
  done: '已完成',
  failed: '失败',
  canceled: '已取消'
}

export function taskHandoffPrompt(
  task: Pick<BackgroundTaskView, 'title' | 'status' | 'error'>,
  result?: string
): string {
  const lines = ['后台任务已结束，请根据下面的结果继续处理。', `任务：${task.title}`]
  if (task.status !== 'running') lines.push(`状态：${STATUS_TEXT[task.status]}`)
  const body = result?.trim()
  if (body) {
    lines.push('结果：', body)
  } else if (task.error?.trim()) {
    lines.push(`错误：${task.error.trim()}`)
  } else {
    lines.push('（没有捕获到输出）')
  }
  return lines.join('\n')
}
