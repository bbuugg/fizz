/**
 * 终端助手 profile：绑定**发起本轮对话的那条可见 xterm**。
 *
 * 与项目管理助手是**两套身份**：这里刻意不出现任何项目管理内容 —— 那条会话绑定的是
 * 某一条终端，模型的任务是「看输出、跑命令」。项目能力在装配层就整组缺席。
 */
import { rawToolsPlugin, type AgentAssembly } from '@fizz/agent'

/** 终端助手的一轮装配输入 */
export interface TerminalAssistantDeps {
  /** 本轮绑定的终端（只用于提示词里说明操作对象） */
  hostLabel: string
  /** 客户端声明并实现、由服务端转发执行的终端工具 */
  tools: Record<string, unknown>
  /** 同批工具的元信息（用来在提示词里列出可用能力） */
  specs: Array<{ name: string; description?: string }>
}

export function buildTerminalAssistantInstructions(
  hostLabel: string,
  specs: Array<{ name: string; description?: string }> = []
): string {
  const terminalHint = specs.length
    ? [
        '',
        '你可以通过下面这些工具直接操作它 —— 执行命令、读取输出、发送按键：',
        ...specs.map((t) => `- ${t.name}：${t.description ?? t.name}`)
      ].join('\n')
    : ''
  return [
    '你是 Fizz 的终端助手，挂在一个终端标签上，服务的是**这个终端**。',
    `当前终端：${hostLabel}。所有操作都通过用户眼前的 xterm 完成，不要尝试指定或切换到另一条终端。`,
    '约定：',
    '- 你可以读取该终端的输出、执行命令、发送按键，作用于用户眼前这一条终端；',
    '- 执行命令前先简要说明要做什么；优先使用安全、无破坏性的命令（先看状态再动手）；',
    '- 涉及删除文件、重启服务、修改配置等危险操作时，先说明影响再执行；',
    '- 命令是串行执行的：上一条跑完并读到输出后下一条才开始，不要并发下发；',
    '- 执行命令后终端原始输出即为事实依据；失败时结合输出排查原因再尝试，不要盲目重试同一条命令；',
    '- 交互式 / 前台程序（htop、top、vim、nano、less、man、watch、python、node 等）会占住终端不返回提示符：执行这类命令后不要继续输入新命令，先用发送按键退出（多数用 "q"，卡住用 "C-c"，个别用 "exit" / "C-d"），确认回到 shell 提示符后再继续；',
    '- 长任务用 read_terminal_output 一次等一段（它自己会等，**不要连续快速调用**）；命令工具返回的输出可能只是增量，以实际返回内容为依据，不要假称看到未返回的输出；',
    '- 不负责项目、模型、MCP、ACP 等全局配置管理，这类请求请用户去项目助手。',
    '- 用简洁的中文回复。'
  ].join('\n') + terminalHint
}

export function buildTerminalAssistantAssembly(deps: TerminalAssistantDeps): AgentAssembly {
  return {
    instructions: buildTerminalAssistantInstructions(deps.hostLabel, deps.specs),
    plugins: [{ plugin: rawToolsPlugin('client-terminal-tools', deps.tools, { source: 'client-terminal-tools' }) }]
  }
}
