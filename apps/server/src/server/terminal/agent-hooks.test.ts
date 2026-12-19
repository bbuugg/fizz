/** 防回归：交互式 CLI 干完一轮不会退出进程，启动时必须按 agent 类型自动接上完成 hook。 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  hasCliAgentCompletionHook,
  installGlobalClaudeHook,
  installGlobalCodeBuddyHook,
  withCliAgentHooks
} from './agent-hooks'

describe('CLI agent 完成 hook 自动安装', () => {
  it('claude 启动时注入 --settings，含 Stop / UserPromptSubmit 回调', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'fizz-hooks-'))
    try {
      const argv = withCliAgentHooks(
        'claude',
        { command: 'claude', args: ['fix bug'] },
        { dataDir, execPath: '/usr/bin/node', platform: 'linux' }
      )
      expect(argv.command).toBe('claude')
      expect(argv.args[0]).toBe('--settings')
      expect(argv.args[1]).toBe(join(dataDir, 'agent-hooks', 'claude-hook-settings.json'))
      expect(argv.args.slice(2)).toEqual(['fix bug'])

      const settings = JSON.parse(await readFile(argv.args[1]!, 'utf8')) as {
        hooks: Record<string, { hooks: { type: string; command: string }[] }[]>
      }
      const stop = settings.hooks.Stop?.[0]?.hooks[0]
      const prompt = settings.hooks.UserPromptSubmit?.[0]?.hooks[0]
      expect(stop?.type).toBe('command')
      expect(stop?.command).toContain('claude-stop')
      expect(stop?.command).toContain('fizz-agent-hook.sh')
      expect(prompt?.command).toContain('claude-prompt')

      const script = await readFile(join(dataDir, 'agent-hooks', 'fizz-agent-hook.mjs'), 'utf8')
      expect(script).toContain('FIZZ_AGENT_HOOK_TOKEN')
      expect(script).toContain('claude-stop')
      expect(script).toContain('last-assistant-message')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('codex 启动时用 -c notify 覆盖本次进程配置，不碰用户全局配置', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'fizz-hooks-'))
    try {
      const argv = withCliAgentHooks(
        'codex',
        { command: 'codex', args: ['do it'] },
        { dataDir, execPath: '/usr/bin/node', platform: 'linux' }
      )
      expect(argv.args[0]).toBe('-c')
      expect(argv.args[1]).toMatch(/^notify=\[/)
      expect(argv.args[1]).toContain('fizz-agent-hook.sh')
      expect(argv.args[1]).toContain("'codex'")
      expect(argv.args.slice(2)).toEqual(['do it'])

      const launcher = await readFile(join(dataDir, 'agent-hooks', 'fizz-agent-hook.sh'), 'utf8')
      expect(launcher).toContain('ELECTRON_RUN_AS_NODE=1')
      expect(launcher).toContain('/usr/bin/node')

      const winArgv = withCliAgentHooks(
        'codex',
        { command: 'codex', args: [] },
        { dataDir, execPath: 'C:\\Fizz\\Fizz.exe', platform: 'win32' }
      )
      expect(winArgv.args[1]).toContain('powershell.exe')
      expect(winArgv.args[1]).toContain('fizz-agent-hook.ps1')
      const ps = await readFile(join(dataDir, 'agent-hooks', 'fizz-agent-hook.ps1'), 'utf8')
      expect(ps).toContain('ELECTRON_RUN_AS_NODE')
      expect(ps).toContain('FIZZ_HOOK_PAYLOAD')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  it('没有 hook 能力的 agent 原样返回，不被误标成已接入', () => {
    const argv = { command: 'gemini', args: ['hello'] }
    expect(hasCliAgentCompletionHook('claude')).toBe(true)
    expect(hasCliAgentCompletionHook('codex')).toBe(true)
    expect(hasCliAgentCompletionHook('codebuddy')).toBe(true)
    expect(hasCliAgentCompletionHook('gemini')).toBe(false)
    expect(withCliAgentHooks('gemini', argv, { dataDir: '/unused' })).toBe(argv)
  })

  it('全局 Claude hook 幂等追加，保留用户已有 hooks，不碰坏 JSON', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fizz-global-hooks-'))
    try {
      const dataDir = join(root, 'data')
      const settingsPath = join(root, '.claude', 'settings.json')
      await mkdir(join(root, '.claude'), { recursive: true })
      await writeFile(
        settingsPath,
        JSON.stringify({
          theme: 'dark',
          hooks: { Stop: [{ hooks: [{ type: 'command', command: 'my-existing-hook' }] }] }
        })
      )
      const options = { dataDir, claudeSettingsPath: settingsPath, execPath: '/usr/bin/node', platform: 'linux' as const }
      installGlobalClaudeHook(options)
      installGlobalClaudeHook(options)
      const config = JSON.parse(await readFile(settingsPath, 'utf8')) as {
        theme: string
        hooks: Record<string, { hooks: { command: string }[] }[]>
      }
      expect(config.theme).toBe('dark')
      const stop = config.hooks.Stop ?? []
      expect(stop).toHaveLength(2)
      expect(stop[0]?.hooks[0]?.command).toBe('my-existing-hook')
      expect(stop[1]?.hooks[0]?.command).toContain('claude-stop')
      expect(stop[1]?.hooks[0]?.command).toContain('fizz-agent-hook.sh')
      const prompt = config.hooks.UserPromptSubmit ?? []
      expect(prompt).toHaveLength(1)
      expect(prompt[0]?.hooks[0]?.command).toContain('claude-prompt')

      // 非法 JSON 原样保留
      await writeFile(settingsPath, '{ not json')
      installGlobalClaudeHook(options)
      expect(await readFile(settingsPath, 'utf8')).toBe('{ not json')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('CodeBuddy 全局 hook 幂等写入，启动时不猜 --settings 参数', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fizz-codebuddy-hooks-'))
    try {
      const dataDir = join(root, 'data')
      const settingsPath = join(root, '.codebuddy', 'settings.json')
      const options = {
        dataDir,
        codebuddySettingsPath: settingsPath,
        execPath: '/usr/bin/node',
        platform: 'linux' as const
      }
      const argv = { command: 'codebuddy', args: ['fix bug'] }
      expect(withCliAgentHooks('codebuddy', argv, options)).toBe(argv)
      installGlobalCodeBuddyHook(options)
      const config = JSON.parse(await readFile(settingsPath, 'utf8')) as {
        hooks: Record<string, { hooks: { command: string }[] }[]>
      }
      const prompt = config.hooks.UserPromptSubmit ?? []
      const stop = config.hooks.Stop ?? []
      expect(prompt).toHaveLength(1)
      expect(stop).toHaveLength(1)
      expect(prompt[0]?.hooks[0]?.command).toContain('codebuddy-prompt')
      expect(stop[0]?.hooks[0]?.command).toContain('codebuddy-stop')
      expect(stop[0]?.hooks[0]?.command).toContain('fizz-agent-hook.sh')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
