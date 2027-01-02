/**
 * 统一 Agent 运行时（终端型 CLI 分支）：目录、实时状态、发消息 / 中断 / 停止的统一入口。
 *
 * 与内置 Agent（`packages/agent`）和 ACP（`packages/acp`）并列；真正跑在 PTY 里，身份由
 * `agent-status` 的 hook / OSC 状态维护，生命周期归 `terminalSessions`。
 */
import type { CliAgentCatalogEntry, TerminalAgentStatus } from '@fizz/workspace/terminal-agent'
import { listCliAgents } from './agent-resolver'
import { getTerminalAgentStatus, listTerminalAgentStatuses } from './agent-status'
import { sendAgentMessage, serializeAgentInput } from './agent-input'
import { terminalSessions } from './persistent'

export const agentRuntime = {
  /** CLI agent 目录（含本机安装探测） */
  listCatalog(): Promise<CliAgentCatalogEntry[]> {
    return listCliAgents()
  },
  /** 所有终端内 CLI agent 的实时状态 */
  listStatuses(): TerminalAgentStatus[] {
    return listTerminalAgentStatuses()
  },
  status(terminalId: string): TerminalAgentStatus | undefined {
    return getTerminalAgentStatus(terminalId)
  },
  /** 给运行中的 CLI agent 终端发送文本（正文落定后单独回车提交） */
  send(terminalId: string, text: string): Promise<boolean> {
    const instance = getTerminalAgentStatus(terminalId)?.instanceId
    return serializeAgentInput(terminalId, () => sendAgentMessage(chunk => {
      const status = getTerminalAgentStatus(terminalId)
      return !!status && status.active !== false && status.instanceId === instance && terminalSessions.write(terminalId, chunk)
    }, text))
  },
  /** 中断当前前台任务（Ctrl+C） */
  interrupt(terminalId: string): boolean {
    return terminalSessions.interrupt(terminalId)
  },
  /** 停止并结束终端进程 */
  stop(terminalId: string): boolean {
    return terminalSessions.kill(terminalId)
  }
}
