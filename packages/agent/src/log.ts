/**
 * 引擎层日志出口（**由宿主注入**，形态照搬 `@fizz/plugin` 的 `setPluginLogSink`）。
 *
 * ## 为什么需要它
 *
 * `agent.ts` / `subagents.ts` 里的异常（插件挂载失败、子智能体看门狗超时、派活钩子出错、
 * 子智能体执行失败、turn:finish 钩子出错……）过去只 `console.error / warn`。打包后的
 * 桌面端主进程**没有控制台窗口**，这些「一轮对话看起来正常、其实某个环节已经挂了」的
 * 线索在界面上完全看不到 —— 日志面板（`features/logs`）里也一条都没有。
 *
 * 这里留一个宿主注入的出口：服务端启动时把 `appLog` 接进来（见
 * `apps/server/src/server/agent-log-sink.ts`），写进日志面板的「Agent」页。
 *
 * ## 为什么是注入而不是直接 import
 *
 * `packages/agent` 不依赖 `@fizz/workspace`（`package.json` 没有它，包边界也不允许反向
 * 拖进存储层），所以只能由本来就同时依赖两边的服务端把出口塞进来。
 *
 * 三条约束（与插件 Logger 一致）：
 * - 出口可选：没注入时行为与从前一致（只 console），单测 / 浏览器侧不受影响；
 * - 仍保留 console：单测与终端排障依赖 `console.warn / error`（如 `subagents.test.ts`
 *   断言 `console.warn` 的调用参数），不能只留 sink；
 * - 出口抛错必须吞掉：日志写不出去不能反过来把这一轮对话拖垮。
 */

/** 会进应用日志的级别（`info` 用来记「非错误但值得留档」的事件，如派活汇总） */
export type AgentLogLevel = 'info' | 'warn' | 'error'

/** 一条引擎日志（参数已格式化为 `detail`，怎么落盘由宿主决定） */
export interface AgentLogRecord {
  level: AgentLogLevel
  /** 单行正文 */
  message: string
  /** 多行补充（其余参数拼起来） */
  detail?: string
}

export type AgentLogSink = (record: AgentLogRecord) => void

let sink: AgentLogSink | null = null

/**
 * 注入 / 摘除日志出口（`null` = 摘除）。宿主启动时调一次即可；后注入的覆盖前一个。
 */
export function setAgentLogSink(next: AgentLogSink | null): void {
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

/**
 * 记一条引擎日志：**console 照旧** + 转发给注入的出口（若有）。
 *
 * 参数形态与原生 `console.warn(message, ...args)` 一致，所以把原来的
 * `console.warn(...)` 直接换成 `agentLog('warn', ...)` 不改变控制台输出。
 */
export function agentLog(level: AgentLogLevel, message: string, ...args: unknown[]): void {
  if (level === 'error') console.error(message, ...args)
  else if (level === 'warn') console.warn(message, ...args)
  else console.info(message, ...args)
  if (!sink) return
  try {
    const detail = args.length ? args.map(textOf).join('\n') : undefined
    sink({ level, message, ...(detail ? { detail } : {}) })
  } catch {
    /* 日志出口失败不抛：它的职责是记录，不是阻断 */
  }
}
