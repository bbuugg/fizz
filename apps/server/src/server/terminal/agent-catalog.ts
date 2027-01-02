/**
 * CLI agent 目录与探测：哪些终端型 agent 可用、默认怎么启动、带 prompt 时怎么传参。
 *
 * 只做「启动 + 识别」这一层，不介入它们各自的内部协议；支持 ACP 的 CLI 仍可由用户
 * 单独添加为 ACP agent（结构化聊天），这里同时标注 `acp: true` 供界面提示。
 */
import type { CliAgentCatalogEntry, CliAgentConfig } from '@fizz/workspace/terminal-agent'

export interface CliAgentDefinition extends CliAgentCatalogEntry {
  /** prompt 是直接作为位置参数追加，还是作为 `--prompt` 标志值（opencode TUI 保持驻留） */
  promptMode?: CliAgentConfig['promptMode']
  promptFlag?: string
}

export const CLI_AGENTS: CliAgentDefinition[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    description: 'Anthropic Claude Code CLI',
    command: 'claude',
    args: [],
    promptMode: 'arg'
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    description: 'OpenAI Codex CLI',
    command: 'codex',
    args: [],
    promptMode: 'arg'
  },
  {
    id: 'codebuddy',
    name: 'CodeBuddy',
    description: 'Tencent CodeBuddy CLI',
    command: 'codebuddy',
    args: [],
    acp: true,
    promptMode: 'arg'
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    description: 'Google Gemini CLI',
    command: 'gemini',
    args: [],
    acp: true,
    promptMode: 'arg'
  },
  {
    id: 'opencode',
    name: 'opencode',
    description: 'opencode terminal agent',
    command: 'opencode',
    args: [],
    acp: true,
    promptMode: 'flag',
    promptFlag: '--prompt'
  },
  {
    id: 'copilot',
    name: 'Copilot CLI',
    description: 'GitHub Copilot CLI',
    command: 'copilot',
    args: [],
    acp: true,
    promptMode: 'arg'
  },
  {
    id: 'cursor-agent',
    name: 'Cursor Agent',
    description: 'Cursor CLI agent',
    command: 'cursor-agent',
    args: [],
    promptMode: 'arg'
  },
  {
    id: 'pi',
    name: 'Pi',
    description: 'Pi CLI agent',
    command: 'pi',
    args: [],
    acp: true,
    promptMode: 'arg'
  }
]

export function getCliAgent(id: string): CliAgentDefinition | undefined {
  return CLI_AGENTS.find((entry) => entry.id === id)
}

/** 简单跨平台 shell 引号（autoCommand 写进 PTY 的 shell 行） */
export function quoteShellArg(value: string): string {
  if (!value) return '""'
  if (/^[A-Za-z0-9_./:=@%+,-]+$/.test(value)) return value
  if (process.platform === 'win32') {
    return `"${value.replace(/"/g, '\\"')}"`
  }
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** 构造在终端里启动 CLI agent 的命令行（prompt 可选；用于需要 shell 行文本的场景） */
export function buildCliAgentCommand(agent: CliAgentDefinition, prompt?: string): string {
  const { command, args } = buildCliAgentArgv(agent, prompt)
  return [command, ...args].map(quoteShellArg).join(' ')
}

/**
 * 构造直接 spawn 的 argv（CLI agent 当 PTY 主进程启动）：不经过 shell，退出 agent 即结束终端。
 * prompt 作为位置参数追加；opencode 用 `--prompt` 进入常驻 TUI（`run` 是一次性的，跑完即退）。
 */
export function buildCliAgentArgv(
  agent: CliAgentDefinition,
  prompt?: string
): { command: string; args: string[] } {
  const args = [...agent.args]
  const trimmed = prompt?.trim() ?? ''
  switch (agent.promptMode) {
    case 'template':
      return { command: agent.command, args: args.map(arg => arg.replaceAll('{prompt}', () => trimmed)) }
    case 'terminal-input':
    case 'none':
      break
    case 'flag':
      if (trimmed) args.push(agent.promptFlag!, trimmed)
      break
    default:
      if (trimmed) args.push(trimmed)
  }
  return { command: agent.command, args }
}
