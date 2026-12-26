/** 插件详情按需读取的内存快照；不随插件列表分发。 */
export interface PluginLogEntry {
  at: number
  level: 'info' | 'warn' | 'error'
  source: 'plugin' | 'process' | 'load' | 'mount' | 'rpc'
  message: string
  method?: string
  durationMs?: number
}

export interface PluginDiagnostics {
  /** 最新优先。最近一次错误可早于窗口内的第一条记录。 */
  entries: PluginLogEntry[]
  lastError?: PluginLogEntry
  retryAt?: number
}
