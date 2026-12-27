export const SYSTEM_MONITOR_REFRESH_INTERVALS = [1000, 2000, 3000, 5000, 10000] as const

/** select 设置以字符串落盘，面板和采样响应使用毫秒数。 */
export function refreshInterval(value: unknown): number {
  return SYSTEM_MONITOR_REFRESH_INTERVALS.find(ms => value === ms || value === String(ms)) ?? 3000
}
