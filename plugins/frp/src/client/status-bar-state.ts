import type { StatusInfo } from '../shared/types'

type Status = Pick<StatusInfo, 'running' | 'installing' | 'lastError'>

/** 这里只报告插件进程存活，不将配置的映射数量或端点误报为隧道在线。 */
export function statusBarState(status: Status | null, busy = false, failed = false) {
  const disabled = !status || busy || failed || status.installing
  const label = failed ? '状态不可用' : busy ? '操作中…' : !status ? '加载中…'
    : status.installing ? '安装中…' : status.lastError ? '异常' : status.running ? '运行中' : '未运行'
  return {
    label,
    warning: failed || !!status?.lastError,
    running: !failed && !!status?.running,
    start: !disabled && !status.running,
    stop: !disabled && status.running,
    restart: !disabled
  }
}
