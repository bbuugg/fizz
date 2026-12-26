import { existsSync } from 'node:fs'

/**
 * Windows 上把 CLI agent 的主进程换成 PowerShell 包装：
 * `codex` / `claude` 常是 `.cmd` / shim（npm、pnpm、mise），ConPTY 直接 CreateProcess 启动
 * 批处理会把参数拼错（实测 mise 报 `batch file arguments are invalid`）。用 PowerShell 的
 * 调用运算符解析 PATH 上的命令并转发参数，codex 退出后 PowerShell 也退出（PTY 仍直接结束）。
 */
function resolveWindowsPowerShell(): string {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  const candidate = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  return existsSync(candidate) ? candidate : 'powershell.exe'
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export function buildWindowsAgentLaunch(agent: { command: string; args: string[] }): {
  file: string
  args: string[]
} {
  const invocation = [`& ${psSingleQuote(agent.command)}`, ...agent.args.map(psSingleQuote)].join(' ')
  return {
    file: resolveWindowsPowerShell(),
    args: ['-NoLogo', '-NoProfile', '-Command', `${invocation}; exit $LASTEXITCODE`]
  }
}
