/**
 * 把**引擎层**（`@fizz/agent` 与 `@fizz/acp`）的日志接进应用日志（日志面板的「Agent」页）。
 *
 * ## 为什么需要这一步
 *
 * 一轮对话里最容易被漏掉的异常不在 HTTP 层，而在引擎内部：插件挂载失败本轮跳过、
 * 子智能体看门狗超时 / 执行失败、delegation 钩子出错、`turn:finish` 钩子出错、
 * ACP 切换模型 / 模式失败、`session/load` 退回 `session/new`……它们过去只写 console，
 * 桌面端打包后没有控制台窗口 → 表现是「对话照常回了，但某个环节其实挂了」却查无实据。
 *
 * ## 为什么是宿主注入
 *
 * `packages/agent` / `packages/acp` 都不依赖 `@fizz/workspace`（包边界不允许），
 * 所以由同时依赖两边的服务端把 `appLog` 塞进各自的 `set*LogSink`（与
 * `plugin-log-sink.ts` 同一个套路）。
 *
 * 两条都归到 `agent` 命名空间：日志面板里「Agent」一页就是排障一轮对话该看的地方，
 * 正文自带 `[agent]` / `[subagent]` / `[acp]` 前缀区分来源。
 *
 * ⚠️ 幂等：重复调用只会覆盖同一个出口（sink 是单槽）。
 */
import { appLog } from '@fizz/workspace'
import { setAgentLogSink } from '@fizz/agent'
import { setAcpLogSink } from '@fizz/acp'

/** 装上出口（服务端启动时在 `appLog.init` 之后调一次） */
export function installAgentLogSink(): void {
  const write = (record: { level: 'info' | 'warn' | 'error'; message: string; detail?: string }): void => {
    appLog.log('agent', record.level, record.message, record.detail || undefined)
  }
  setAgentLogSink(write)
  setAcpLogSink(write)
}
