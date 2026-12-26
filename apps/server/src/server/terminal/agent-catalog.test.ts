/** 钉住 CLI agent 目录的基本元信息与启动命令拼装（不探测本机 PATH，不启动进程）。 */
import { describe, expect, it } from 'vitest'
import { buildCliAgentArgv, buildCliAgentCommand, CLI_AGENTS, getCliAgent } from './agent-catalog'

describe('cli agent catalog', () => {
  it('内置目录 id 唯一且命令非空', () => {
    const ids = CLI_AGENTS.map((agent) => agent.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(getCliAgent('claude')?.command).toBe('claude')
    expect(getCliAgent('codebuddy')?.command).toBe('codebuddy')
    expect(getCliAgent('missing')).toBeUndefined()
  })

  it('prompt 作为参数追加；opencode 用 --prompt 保持常驻 TUI', () => {
    const claude = getCliAgent('claude')!
    expect(buildCliAgentCommand(claude)).toBe('claude')
    expect(buildCliAgentCommand(claude, 'fix the bug')).toContain('claude')
    expect(buildCliAgentCommand(claude, 'fix the bug')).toContain('fix the bug')
    const opencode = getCliAgent('opencode')!
    expect(buildCliAgentCommand(opencode, 'fix the bug')).toBe(
      process.platform === 'win32' ? 'opencode --prompt "fix the bug"' : "opencode --prompt 'fix the bug'"
    )
  })

  it('直接 spawn 的 argv 不经过 shell，prompt 作为参数追加', () => {
    const claude = getCliAgent('claude')!
    expect(buildCliAgentArgv(claude)).toEqual({ command: 'claude', args: [] })
    expect(buildCliAgentArgv(claude, 'fix the bug')).toEqual({
      command: 'claude',
      args: ['fix the bug']
    })
    const opencode = getCliAgent('opencode')!
    expect(buildCliAgentArgv(opencode, 'fix the bug')).toEqual({
      command: 'opencode',
      args: ['--prompt', 'fix the bug']
    })
  })
})
