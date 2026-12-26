/**
 * 插件斜线命令清单的轻量 store（与界面清单一起刷新）。
 *
 * 单独成零重依赖模块：斜线命令纯逻辑 / 单测可以直接同步读取，不必把插件前端运行时
 * （React / UI 原语 / Monaco）拖进 Node 测试环境。
 */
import type { PluginCommandView } from '@fizz/contracts/agent-api'

let commands: PluginCommandView[] = []
const listeners = new Set<() => void>()

export function getPluginCommands(): PluginCommandView[] {
  return commands
}

export function setPluginCommands(next: PluginCommandView[]): void {
  commands = next
  for (const listener of listeners) listener()
}

export function subscribePluginCommands(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
