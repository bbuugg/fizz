import type { BackgroundTaskLogLine, BackgroundTaskStatus } from '@fizz/contracts'

/** 与服务端 `plugin-installer.ts` 输出的 `[step:N]` 标记一一对应 */
export const PLUGIN_INSTALL_STEPS = [
  '校验并准备插件包',
  '写入插件目录',
  '安装 npm 依赖',
  '加载与体检'
] as const

export type InstallStepState = 'done' | 'running' | 'error' | 'canceled' | 'pending'

/**
 * 从后台任务日志里的 `[step:N]` 推导各步骤状态：终态后不允许再把「当前步」停在 running
 * （任务失败/取消时把失败所在步标成 error/canceled，后续步骤保持 pending）。
 */
export function resolveInstallStepStates(
  status: BackgroundTaskStatus,
  logs: readonly BackgroundTaskLogLine[]
): InstallStepState[] {
  let maxStep = 0
  for (const line of logs) {
    const match = /^\[step:(\d)\]/.exec(line.text)
    if (match) maxStep = Math.max(maxStep, Math.min(PLUGIN_INSTALL_STEPS.length, Number(match[1])))
  }
  const current = maxStep === 0 ? 1 : maxStep
  return PLUGIN_INSTALL_STEPS.map((_, index) => {
    const step = index + 1
    if (status === 'done' || step < current) return 'done'
    if (step > current) return 'pending'
    if (status === 'failed') return 'error'
    if (status === 'canceled') return 'canceled'
    return 'running'
  })
}

export function cleanInstallLogText(text: string): string {
  return text.replace(/^\[step:\d\]\s*/, '')
}
