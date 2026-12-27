import type { StatusInfo } from '../shared/types'

type Status = Pick<StatusInfo, 'running' | 'managed' | 'installing' | 'lastError' | 'webURL'>

/** 状态不可用时不把旧快照当作实时状态；外部进程永远不开放停止 / 重启。 */
export function statusBarState(status: Status | null, busy = false, failed = false) {
  const disabled = !status || busy || failed || status.installing
  const label = failed ? '状态不可用' : busy ? '操作中…' : !status ? '加载中…'
    : status.installing ? '安装中…' : status.lastError ? '异常' : status.running ? '运行中' : '未运行'
  return {
    label,
    warning: failed || !!status?.lastError,
    running: !failed && !!status?.running,
    start: !disabled && !status.running,
    stop: !disabled && status.running && status.managed,
    restart: !disabled && (!status.running || status.managed),
    models: !disabled,
    web: !disabled && status.running && !!status.webURL
  }
}
