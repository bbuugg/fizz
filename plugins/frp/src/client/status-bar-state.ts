import type { RoleStatus, StatusInfo } from '../shared/types'

type Process = Pick<RoleStatus, 'running' | 'lastError'>
type Status = { frpc: Process; frps: Process; installing: boolean }

/** 快捷操作按角色判断，不能用另一端的存活或错误放行当前端。 */
export function processControlState(status: Process | null, installing = false, busy = false, failed = false) {
  const disabled = !status || busy || failed || installing
  const label = failed ? '状态不可用' : busy ? '操作中…' : !status ? '加载中…'
    : status.lastError ? '异常' : status.running ? '运行中' : '未运行'
  return {
    label,
    warning: failed || !!status?.lastError,
    running: !failed && !!status?.running,
    start: !disabled && !status.running,
    stop: !disabled && status.running,
    restart: !disabled
  }
}

/** 汇总仅报告插件进程存活，不将映射数量或端点误报为隧道在线。 */
export function statusBarState(status: Status | null, busy = false, failed = false) {
  const warning = failed || !!status?.frpc.lastError || !!status?.frps.lastError
  const label = failed ? '状态不可用' : busy ? '操作中…' : !status ? '加载中…'
    : status.installing ? '安装中…' : warning ? '异常'
    : status.frpc.running && status.frps.running ? '两端运行中'
    : status.frpc.running ? '仅客户端运行中' : status.frps.running ? '仅服务端运行中' : '未运行'
  return { label, warning, running: !failed && !!status && (status.frpc.running || status.frps.running) }
}

/** 控制回包只更新一端，不能覆盖另一端正在操作后的状态。 */
export function mergeRoleStatus(previous: StatusInfo | null, next: RoleStatus): StatusInfo | null {
  return previous ? { ...previous, [next.role]: next } : previous
}
