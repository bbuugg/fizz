/**
 * 从「进程命令行 / 终端标题 / OSC 7501 app 字段」识别 CLI agent 身份。
 *
 * 这是终端里手动输入 agent 时的身份入口：不依赖 Fizz 自己启动 agent（那条靠启动参数
 * 注入 agentId），而是从运行中的进程与终端输出反推它是谁。
 */
import { CLI_AGENTS, getCliAgent } from './agent-catalog'

const BINARY_TO_AGENT = new Map<string, string>()
const PACKAGE_MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
  ['claude', /@anthropic-ai\/claude-code|claude-code[\\/]|\/claude-code\b/i],
  ['codex', /@openai\/codex|codex-cli[\\/]|\/codex\b/i],
  ['codebuddy', /@tencent-ai\/codebuddy-code|node_modules[\\/]codebuddy-code[\\/]/i],
  ['gemini', /@google\/gemini-cli|gemini-cli[\\/]/i],
  ['opencode', /opencode-ai|opencode[\\/]/i],
  ['copilot', /@github\/copilot|copilot-cli[\\/]/i],
  ['cursor-agent', /cursor-agent/i],
  ['pi', /pi-coding-agent|@mariozechner\/pi/i]
]

for (const agent of CLI_AGENTS) {
  for (const name of [agent.id, agent.command]) {
    const normalized = name.toLowerCase()
    if (normalized) BINARY_TO_AGENT.set(normalized, agent.id)
  }
}
// 常见别名 / 二进制名（不带 .exe / .cmd 等扩展名）
for (const [alias, agentId] of [
  ['claude-code', 'claude'],
  ['claude', 'claude'],
  ['codex', 'codex'],
  ['codebuddy', 'codebuddy'],
  ['codebuddy-code', 'codebuddy'],
  ['gemini', 'gemini'],
  ['gemini-cli', 'gemini'],
  ['opencode', 'opencode'],
  ['copilot', 'copilot'],
  ['cursor-agent', 'cursor-agent'],
  ['pi', 'pi'],
  ['pi-agent', 'pi']
] as const) {
  BINARY_TO_AGENT.set(alias, agentId)
}

const INTERPRETERS = new Set(['node', 'nodejs', 'npx', 'npm', 'pnpm', 'yarn', 'bun', 'bunx', 'deno', 'python', 'python3', 'pythonw', 'uv', 'uvx'])

/** 整个标题 token 匹配，排除 cwd 路径（`/home/codex/app`）里的名字 */
const TITLE_AGENTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['opencode', /(?:^|[^\w./\\-])open\s?code(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['codex', /(?:^|[^\w./\\-])codex(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['codebuddy', /(?:^|[^\w./\\-])codebuddy(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['gemini', /(?:^|[^\w./\\-])gemini(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['copilot', /(?:^|[^\w./\\-])copilot(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['cursor-agent', /(?:^|[^\w./\\-])cursor[- ]agent(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['claude', /(?:^|[^\w./\\-])claude(?:\s+code)?(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['pi', /(?:^|[^\w./\\-])pi(?:\.[a-z]{2,4})?(?![\w./\\-])/i],
  ['pi', /^\s*[πΠ]\s/]
]

const APP_TO_AGENT: Readonly<Record<string, string>> = {
  'claude-code': 'claude',
  claude: 'claude',
  codex: 'codex',
  'codex-cli': 'codex',
  codebuddy: 'codebuddy',
  'codebuddy-code': 'codebuddy',
  gemini: 'gemini',
  'gemini-cli': 'gemini',
  opencode: 'opencode',
  copilot: 'copilot',
  'cursor-agent': 'cursor-agent',
  cursor: 'cursor-agent',
  pi: 'pi'
}

/** 按 shell 规则粗分命令行参数（引号内空格不拆），够识别 agent 入口即可 */
export function tokenizeCommandLine(commandLine: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i]!
    if (quote) {
      if (ch === quote) quote = null
      else if (ch === '\\' && quote === '"' && i + 1 < commandLine.length) current += commandLine[++i]
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current) tokens.push(current)
      current = ''
      continue
    }
    current += ch
  }
  if (current) tokens.push(current)
  return tokens
}

/** basename 去引号、去路径、去 Windows 可执行/脚本扩展名 */
export function normalizeProcessName(raw: string): string {
  const unquoted = raw.trim().replace(/^["']|["']$/g, '')
  const base = unquoted.split(/[\\/]/).pop() ?? unquoted
  return base.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1|js|mjs|cjs)$/i, '')
}

function agentForBinaryName(name: string): string | undefined {
  const exact = BINARY_TO_AGENT.get(name)
  if (exact) return exact
  // Codex / Qoder 之类的版本化包装二进制；只匹配已知前缀，避免误伤
  if (name.startsWith('codex-')) return 'codex'
  if (name.startsWith('cursor-agent-')) return 'cursor-agent'
  return undefined
}

function agentForPackageMarkers(tokens: readonly string[]): string | undefined {
  const joined = tokens.join(' ')
  for (const [agentId, pattern] of PACKAGE_MARKERS) {
    if (pattern.test(joined)) return agentId
  }
  return undefined
}

/**
 * 从 `ps` / Process API 拿到的完整命令行识别 agent。
 * 识别不出来返回 null（普通 shell、编辑器、构建命令都不能被误认成 agent）。
 */
export function recognizeAgentFromCommandLine(commandLine: string): string | null {
  const tokens = tokenizeCommandLine(commandLine)
  if (tokens.length === 0) return null
  const first = normalizeProcessName(tokens[0]!)
  const direct = agentForBinaryName(first)
  if (direct) return direct
  // `node .../claude-code/cli.js`、`npx @openai/codex` 这类解释器 / 包管理器包装
  if (INTERPRETERS.has(first)) {
    const fromPackage = agentForPackageMarkers(tokens.slice(1))
    if (fromPackage) return fromPackage
    // 解释器的非 flag 参数若是脚本路径，按脚本名再认一次
    for (const token of tokens.slice(1)) {
      if (token.startsWith('-')) continue
      if (!/[\\/]/.test(token)) continue
      const byScript = agentForBinaryName(normalizeProcessName(token))
      if (byScript) return byScript
    }
  }
  return null
}

/** 终端标题里的 agent 名字（Claude Code / Codex / Gemini CLI 等会把自己的名字写进 OSC 0/2） */
export function recognizeAgentFromTitle(title: string): string | null {
  const text = title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (!text) return null
  for (const [agentId, pattern] of TITLE_AGENTS) {
    if (pattern.test(text)) return agentId
  }
  // Claude Code 工作态标题常只有状态前缀（✳ / . / * / 盲文 spinner），不写名字
  if (/^(?:✳|\.|\*)(?:\s|$)/.test(text) || /^[\u2800-\u28ff](?:\s|$)/.test(text)) return 'claude'
  return null
}

/** OSC 7501 `app` 字段 → Fizz agent id（未知 app 原样透传，供通用状态展示） */
export function mapProgramStatusApp(app: string | undefined): string | undefined {
  if (!app) return undefined
  const normalized = app.trim().toLowerCase()
  if (!normalized) return undefined
  if (Object.hasOwn(APP_TO_AGENT, normalized)) return APP_TO_AGENT[normalized]
  return /^[a-z0-9._-]+$/.test(normalized) ? normalized : undefined
}

export function agentDisplayName(agentId: string): string {
  return getCliAgent(agentId)?.name ?? agentId
}
