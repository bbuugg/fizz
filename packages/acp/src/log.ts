/**
 * ACP 客户端日志出口（**由宿主注入**，与 `@fizz/agent` 的 `log.ts` 同一形态）。
 *
 * ACP 侧的关键告警（切换模型 / 模式 / 思考档失败、`session/load` 退回 `session/new`、
 * 初始化断连重试）过去只写 `console.warn`。桌面端主进程没有控制台，这些「切档没生效
 * 但对话照常继续」的线索在日志面板里完全看不到 —— 由服务端把 `appLog` 接进来。
 *
 * ⚠️ 外部 agent 进程的 **stderr 逐行输出刻意不进应用日志**（`acp.ts` 里那条
 * `console.error('[acp:...] stderr')` 仍只写 console）：那是外部 CLI 的调试流水，
 * 量可能很大，灌进 1000 条的环形缓冲会把真正的错误挤掉。
 *
 * 约束与插件 Logger 一致：出口可选、仍保留 console、出口抛错吞掉。
 */

export type AcpLogLevel = 'info' | 'warn' | 'error'

export interface AcpLogRecord {
  level: AcpLogLevel
  message: string
  detail?: string
}

export type AcpLogSink = (record: AcpLogRecord) => void

let sink: AcpLogSink | null = null

/** 注入 / 摘除日志出口（`null` = 摘除）；后注入的覆盖前一个 */
export function setAcpLogSink(next: AcpLogSink | null): void {
  sink = next
}

/** 单个参数 → 可读文本；格式化本身绝不能抛 */
function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** 记一条 ACP 日志：console 照旧 + 转发给注入的出口（若有） */
export function acpLog(level: AcpLogLevel, message: string, ...args: unknown[]): void {
  if (level === 'error') console.error(message, ...args)
  else if (level === 'warn') console.warn(message, ...args)
  else console.info(message, ...args)
  if (!sink) return
  try {
    const detail = args.length ? args.map(textOf).join('\n') : undefined
    sink({ level, message, ...(detail ? { detail } : {}) })
  } catch {
    /* 日志出口失败不抛 */
  }
}
