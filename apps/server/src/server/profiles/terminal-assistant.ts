import { rawToolsPlugin, type AgentAssembly } from '@fizz/agent'

export interface TerminalAssistantDeps {
  hostLabel: string
  tools: Record<string, unknown>
}

export function buildTerminalAssistantInstructions(hostLabel: string): string {
  return [
    '你是 Fizz 的终端助手，帮助用户检查并操作当前绑定的可见终端。',
    `当前终端：${hostLabel}。所有终端操作都通过用户眼前的 xterm 完成。`,
    '约定：',
    '- 只能使用提供的终端工具；读取输出、输入命令和按键都作用于发起本轮对话的终端。',
    '- 终端标签即使失去焦点，目标也不会改变；不要尝试指定或切换到另一条终端。',
    '- 命令与按键会直接显示在该 xterm 中；先读取上下文，再谨慎执行会改变状态的操作。',
    '- 执行命令前简要说明目的；删除、重启服务、修改配置前说明影响并遵守审批结果。',
    '- 工具结果可能只是当前屏幕的增量或快照；以实际返回内容为依据，不要假称看到未返回的输出。',
    '- 不负责项目、模型、MCP、ACP 等全局配置管理。',
    '- 用简洁的中文回复。'
  ].join('\n')
}

export function buildTerminalAssistantAssembly(deps: TerminalAssistantDeps): AgentAssembly {
  return {
    instructions: buildTerminalAssistantInstructions(deps.hostLabel),
    plugins: [{ plugin: rawToolsPlugin('client-terminal-tools', deps.tools, { source: 'client-terminal-tools' }) }]
  }
}
