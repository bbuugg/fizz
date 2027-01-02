/** 目录、手动 PTY、worker 与设置探针共用同一份解析规则。只有启动时解密环境变量。 */
import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { CliAgentActionResult, CliAgentConfig, CliAgentView } from '@fizz/workspace/terminal-agent'
import { markDirty, store } from '../state'
import { buildCliAgentArgv, CLI_AGENTS, getCliAgent } from './agent-catalog'
import { clearDiscovery, executable, expandHome, findExecutable } from './agent-discovery'
import { hasCliAgentCompletionHook } from './agent-hooks'
import { buildWindowsAgentLaunch } from './agent-windows'

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const text = z
  .string()
  .max(8192)
  .regex(/^[^\0]*$/)
const directory = text.trim().refine((value) => isAbsolute(expandHome(value)))
const profile = z.object({
  id,
  name: text.trim().min(1).max(120),
  description: text.optional(),
  preset: id.optional(),
  enabled: z.boolean(),
  allowDelegation: z.boolean(),
  launchMode: z.enum(['auto', 'path', 'custom']),
  command: text.trim(),
  args: z.array(text).max(128),
  searchDirs: z.array(directory).max(16).optional(),
  promptMode: z.enum(['arg', 'flag', 'template', 'terminal-input', 'none']),
  promptFlag: text.trim().optional(),
  completionMode: z.enum(['auto', 'hook', 'osc', 'idle', 'exit']),
  idleTimeoutMs: z.number().int().min(1000).max(600000).optional(),
  inputDelayMs: z.number().int().min(0).max(60000).optional()
})
const actionSchema = z.union([
  z.object({ action: z.literal('refresh') }),
  z.object({ action: z.literal('remove'), id }),
  z.object({ action: z.literal('toggle'), id, enabled: z.boolean() }),
  z.object({ action: z.literal('files'), directory }),
  z.object({
    action: z.enum(['test', 'save']),
    config: profile,
    create: z.boolean().optional(),
    env: z.record(z.string().regex(/^(?!FIZZ_)[A-Z_][A-Z0-9_]*$/i), text.nullable()).optional()
  })
])

function builtin(id: string): CliAgentConfig | undefined {
  const base = getCliAgent(id)
  if (!base) return undefined
  return {
    ...base,
    preset: id,
    enabled: true,
    allowDelegation: true,
    launchMode: 'auto',
    promptMode: base.promptMode ?? 'arg',
    completionMode: 'auto'
  }
}

function stored(id: string) {
  return store.snapshot().cliAgents?.find((item) => item.id === id)
}

export function cliProfile(id: string): CliAgentConfig | undefined {
  const saved = stored(id)
  if (!saved) return builtin(id)
  const { env: _encrypted, ...config } = saved
  return config
}

export function canDelegate(id: string): boolean {
  const config = cliProfile(id)
  return !!config && config.enabled && config.allowDelegation && config.promptMode !== 'none'
}

function normalize(config: CliAgentConfig): CliAgentConfig {
  const preset = getCliAgent(config.id)?.id ?? config.preset
  const base = preset ? getCliAgent(preset) : undefined
  if (preset && !base) throw new Error('未知 CLI 预设')
  const command = config.launchMode === 'auto' && base ? base.command : config.command
  if (!command) throw new Error('请填写可执行文件或命令')
  if (!isAbsolute(expandHome(command)) && (config.launchMode === 'path' || /[/\\]/.test(command))) {
    throw new Error('请填写服务主机上的绝对路径')
  }
  if (config.promptMode === 'flag' && !config.promptFlag) throw new Error('请填写任务参数名')
  if (config.promptMode === 'template' && !config.args.some((arg) => arg.includes('{prompt}'))) {
    throw new Error('启动参数中需要包含 {prompt}')
  }
  if (config.completionMode === 'hook' && !hasCliAgentCompletionHook(preset ?? '')) {
    throw new Error('当前预设不支持内置 Hook')
  }
  return { ...config, preset, command, allowDelegation: config.promptMode !== 'none' && config.allowDelegation }
}

export async function listCliAgents(): Promise<CliAgentView[]> {
  const ids = new Set([...CLI_AGENTS.map((a) => a.id), ...(store.snapshot().cliAgents ?? []).map((a) => a.id)])
  return [...ids].map((id) => {
    const config = cliProfile(id)!
    const saved = stored(id)
    const path = findExecutable(config.command, config.searchDirs)
    return {
      ...config,
      builtin: !!getCliAgent(id),
      overridden: !!saved,
      installed: !!path,
      path,
      envKeys: Object.keys(saved?.env ?? {})
    }
  })
}

function launch(config: CliAgentConfig, secrets: Record<string, string>, prompt?: string) {
  const command = findExecutable(config.command, config.searchDirs, true)
  if (!command) throw new Error(`找不到可执行文件：${config.command}`)
  const env = Object.fromEntries(
    Object.entries(secrets).map(([key, value]) => [key, store.decryptSecret(value) ?? ''])
  )
  // 自带 Node 的版本目录常常不在桌面进程的 PATH 中，脚本的 /usr/bin/env node 也要能找到它。
  if (!Object.keys(env).some((k) => (process.platform === 'win32' ? k.toUpperCase() === 'PATH' : k === 'PATH'))) {
    env.PATH = [dirname(command), process.env.PATH].filter(Boolean).join(delimiter)
  }
  return {
    ...buildCliAgentArgv({ ...config, command }, prompt),
    env,
    preset: config.preset,
    completionMode: config.completionMode,
    terminalInput: config.promptMode === 'terminal-input' ? prompt : undefined,
    inputDelayMs: config.inputDelayMs ?? 1200
  }
}

export type CliLaunch = ReturnType<typeof launch>

export function resolveCliLaunch(id: string, prompt?: string, delegated = false): CliLaunch {
  const config = cliProfile(id)
  if (!config?.enabled) throw new Error(`CLI 智能体不存在或已停用：${id}`)
  if (delegated && !canDelegate(id)) throw new Error(`此 CLI 智能体不允许委派：${id}`)
  return launch(config, stored(id)?.env ?? {}, prompt)
}

/** 用户显式点击才执行。只返回版本号，不转发可能带凭据的 stdout/stderr。 */
function testVersion(spec: CliLaunch): Promise<CliAgentActionResult> {
  const args = [...spec.args, '--version']
  const target =
    process.platform === 'win32'
      ? buildWindowsAgentLaunch({ command: spec.command, args })
      : { file: spec.command, args }
  return new Promise((resolve, reject) => {
    execFile(
      target.file,
      target.args,
      {
        env: { ...process.env, ...spec.env },
        windowsHide: true,
        timeout: 4000,
        maxBuffer: 32768,
        killSignal: 'SIGKILL'
      },
      (error, stdout) => {
        if (error) return reject(new Error('已找到程序，但 --version 测试失败或超时'))
        resolve({ path: spec.command, version: stdout.match(/\b[vV]?\d+\.\d+(?:\.\d+){0,2}\b/)?.[0] })
      }
    ).stdin?.end()
  })
}

export async function configureCliAgent(input: unknown): Promise<CliAgentActionResult> {
  const parsed = actionSchema.safeParse(input)
  if (!parsed.success) throw new Error('请检查 CLI 标识、绝对路径、参数、超时和环境变量名')
  const action = parsed.data
  if (action.action === 'files') {
    const root = expandHome(action.directory)
    const files = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isFile() || entry.isSymbolicLink())
      .map((entry) => join(root, entry.name))
      .filter(executable)
      .sort()
    return { files }
  }
  clearDiscovery()
  if (action.action !== 'refresh') {
    const id = 'id' in action ? action.id : action.config.id
    const old = cliProfile(id)
    let next: CliAgentConfig | undefined
    const env = { ...stored(id)?.env }
    if (action.action === 'toggle') {
      if (!old) throw new Error('CLI 智能体不存在')
      next = { ...old, enabled: action.enabled }
    } else if (action.action !== 'remove') {
      if (action.create && old) throw new Error('CLI 标识已存在')
      next = normalize(action.config)
      for (const [key, value] of Object.entries(action.env ?? {})) {
        if (value === null) delete env[key]
        else if (value) {
          if (value.startsWith('enc:v1:')) throw new Error('环境变量值不能使用密文前缀')
          env[key] = store.encryptSecret(value)!
        }
      }
      if (action.action === 'test') return testVersion(launch(next, env))
    }
    store.mutate((data) => {
      data.cliAgents = (data.cliAgents ?? []).filter((a) => a.id !== id)
      if (next) data.cliAgents.push({ ...next, env })
    })
    await store.flushCore()
  }
  markDirty(['cliAgents'])
  return {}
}
