/**
 * 终端 CLI agent 的自动 hook 安装：启动 claude / codex 时注入各自的完成通知配置。
 *
 * 为什么需要它：编排层的 worker 完成判定只认 `done` / `error` 或进程退出，而交互式
 * CLI agent 干完一轮后**进程还停在输入提示符上**，不会自己退出；不装 hook 就只能一直
 * 等（直到用户手动退出 CLI）。这里把 hook 回调脚本与启动参数按 agent 类型自动接上：
 *
 * - Claude Code：`--settings <file>` 追加 Stop / UserPromptSubmit hook；
 * - Codex CLI：`-c notify=[...]` 覆盖本次进程的完成通知（不改用户全局配置）。
 *
 * hook 进程本身从 PTY 继承 `FIZZ_AGENT_HOOK_URL` / `FIZZ_AGENT_HOOK_TOKEN`（逐终端签发，
 * 见 `agent-status.ts`），所以这些文件是全局静态的，放在 `<数据目录>/agent-hooks/` 下。
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDataDir } from '@fizz/workspace'

const HOOK_DIR = 'agent-hooks'
const HOOK_SCRIPT_FILE = 'fizz-agent-hook.mjs'
const CLAUDE_SETTINGS_FILE = 'claude-hook-settings.json'
const WINDOWS_LAUNCHER_FILE = 'fizz-agent-hook.ps1'
const POSIX_LAUNCHER_FILE = 'fizz-agent-hook.sh'

/** 当前自动接入了完成 hook 的 CLI agent（没有的仍走输出空闲兜底） */
export function hasCliAgentCompletionHook(agentId: string): boolean {
  return agentId === 'claude' || agentId === 'codex'
}

/** 独立运行的 hook 回调脚本：读环境变量里的 URL / token，向终端状态接口上报事件 */
const HOOK_SCRIPT = `import { readFileSync } from 'node:fs'

const url = process.env.FIZZ_AGENT_HOOK_URL
const token = process.env.FIZZ_AGENT_HOOK_TOKEN
const mode = process.argv[2] || ''

function parseJson(text) {
  if (!text) return undefined
  try { return JSON.parse(text) } catch { return undefined }
}

function readStdin(timeoutMs) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) { resolve(''); return }
    let data = ''
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      resolve(data)
    }
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { if (data.length < 1_000_000) data += chunk })
    process.stdin.on('end', finish)
    process.stdin.on('error', finish)
    setTimeout(finish, timeoutMs).unref?.()
  })
}

function lastAssistantFromTranscript(path) {
  try {
    const lines = readFileSync(path, 'utf8').trim().split('\\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const entry = parseJson(lines[i])
      if (!entry || entry.type !== 'assistant') continue
      const content = entry.message && entry.message.content
      if (typeof content === 'string' && content.trim()) return content.trim()
      if (Array.isArray(content)) {
        const text = content
          .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text)
          .join('\\n')
          .trim()
        if (text) return text
      }
    }
  } catch {}
  return undefined
}

async function post(payload) {
  if (!url || !token) return
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-fizz-hook-token': token },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000)
    })
  } catch {}
}

async function main() {
  if (!mode) return
  if (mode === 'claude-prompt') {
    await post({ event: 'working' })
    return
  }
  if (mode === 'claude-stop') {
    const payload = parseJson(await readStdin(200)) || {}
    let message = typeof payload.last_assistant_message === 'string' ? payload.last_assistant_message.trim() : ''
    if (!message && typeof payload.transcript_path === 'string') {
      message = lastAssistantFromTranscript(payload.transcript_path) || ''
    }
    await post({ event: 'done', ...(message ? { message } : {}) })
    return
  }
  if (mode === 'codex') {
    const raw = process.argv[3] || process.env.FIZZ_HOOK_PAYLOAD || ''
    const payload = parseJson(raw)
    const type = String((payload && (payload.type || payload.event)) || '').toLowerCase()
    if (type && /(approval|permission|request|waiting)/.test(type)) {
      await post({ event: 'waiting' })
      return
    }
    if (type && /(start|working|tool|exec|begin)/.test(type)) {
      await post({ event: 'working' })
      return
    }
    const messageRaw = payload && (payload['last-assistant-message'] || payload.last_assistant_message)
    const message = typeof messageRaw === 'string' ? messageRaw.trim() : ''
    await post({ event: 'done', ...(message ? { message } : {}) })
    return
  }
  await post({ event: mode })
}

await main()
`

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/** Windows 上给 Codex notify 用的启动器：设好 Electron 的 node 模式，把参数交给回调脚本 */
function windowsLauncher(execPath: string, scriptPath: string): string {
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    'if ($args.Count -gt 1) { $env:FIZZ_HOOK_PAYLOAD = [string]$args[1] }',
    "$env:ELECTRON_RUN_AS_NODE = '1'",
    `& ${psSingleQuote(execPath)} ${psSingleQuote(scriptPath)} $args[0]`,
    'exit $LASTEXITCODE',
    ''
  ].join('\r\n')
}

/** POSIX 上给 Claude hook / Codex notify 用的启动器：保留参数透传（payload 走 argv） */
function posixLauncher(execPath: string, scriptPath: string): string {
  return [
    '#!/bin/sh',
    `ELECTRON_RUN_AS_NODE=1 exec ${shellSingleQuote(execPath)} ${shellSingleQuote(scriptPath)} "$@"`,
    ''
  ].join('\n')
}

function writeIfChanged(filePath: string, content: string, mode?: number): void {
  try {
    if (existsSync(filePath) && readFileSync(filePath, 'utf8') === content) {
      if (mode !== undefined && process.platform !== 'win32') chmodSync(filePath, mode)
      return
    }
  } catch {
    // 读不到就重写
  }
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, content, 'utf8')
  if (mode !== undefined) {
    try {
      chmodSync(tmp, mode)
    } catch {
      // Windows 上 chmod 可能不支持，忽略
    }
  }
  renameSync(tmp, filePath)
}

/** TOML 字符串：优先字面量串（不含引号，避免 Windows PowerShell 传参时被双引号截断） */
function tomlString(value: string): string {
  if (!value.includes("'") && !/[\r\n]/.test(value)) return `'${value}'`
  return JSON.stringify(value)
}

function tomlStringArray(values: string[]): string {
  return `[${values.map(tomlString).join(',')}]`
}

export interface CliAgentHookOptions {
  dataDir?: string
  execPath?: string
  platform?: NodeJS.Platform
}

export interface CliAgentArgv {
  command: string
  args: string[]
}

/**
 * 按 agent 类型给启动参数接上完成 hook。不支持的 agent 原样返回；
 * 文件写入失败也返回原参数（hook 装不上不该让终端起不来）。
 */
export function withCliAgentHooks(
  agentId: string,
  argv: CliAgentArgv,
  options: CliAgentHookOptions = {}
): CliAgentArgv {
  if (!hasCliAgentCompletionHook(agentId)) return argv
  const dataDir = options.dataDir ?? resolveDataDir()
  const execPath = options.execPath ?? process.execPath
  const platform = options.platform ?? process.platform
  const dir = join(dataDir, HOOK_DIR)
  mkdirSync(dir, { recursive: true })
  const scriptPath = join(dir, HOOK_SCRIPT_FILE)
  writeIfChanged(scriptPath, HOOK_SCRIPT)
  const win = platform === 'win32'
  const launcherPath = join(dir, win ? WINDOWS_LAUNCHER_FILE : POSIX_LAUNCHER_FILE)
  writeIfChanged(
    launcherPath,
    win ? windowsLauncher(execPath, scriptPath) : posixLauncher(execPath, scriptPath),
    win ? undefined : 0o755
  )
  if (agentId === 'claude') {
    const launcherCommand = win
      ? `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${launcherPath}"`
      : shellSingleQuote(launcherPath)
    const settingsPath = join(dir, CLAUDE_SETTINGS_FILE)
    const settings = {
      hooks: {
        UserPromptSubmit: [
          { hooks: [{ type: 'command', command: `${launcherCommand} claude-prompt` }] }
        ],
        Stop: [
          { hooks: [{ type: 'command', command: `${launcherCommand} claude-stop` }] }
        ]
      }
    }
    writeIfChanged(settingsPath, `${JSON.stringify(settings, null, 2)}\n`)
    return { command: argv.command, args: ['--settings', settingsPath, ...argv.args] }
  }
  // codex：notify 覆盖本次进程的配置（不改用户全局 ~/.codex/config.toml）
  const launcherArgv = win
    ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', launcherPath, 'codex']
    : [launcherPath, 'codex']
  return {
    command: argv.command,
    args: ['-c', `notify=${tomlStringArray(launcherArgv)}`, ...argv.args]
  }
}
