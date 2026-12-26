/**
 * 斜线命令分发与插件命令注入。
 *
 * 防回归：命令名认不出时按普通正文发送；插件命令按 `requiresWorkspacePath` /
 * `requiresBuiltinAgent` 正确过滤；`noArgs` 命令无参也能直接执行。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '@fizz/i18n'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { PluginCommandView } from '@fizz/contracts/agent-api'
import { builtinSlashCommands, resolveSlashDispatch, type SlashCommandContext } from './slash-commands'
import { setPluginCommands } from './plugin-commands'

afterEach(() => {
  setLanguage('zh')
  setPluginCommands([])
})

function command(patch: Partial<PluginCommandView> = {}): PluginCommandView {
  return {
    pluginId: 'slash-commands',
    pluginName: 'Slash commands',
    name: 'git-commit',
    title: '提交改动',
    description: '让模型看当前改动、生成提交信息并提交',
    rpc: 'commit',
    ...patch
  }
}

function makeContext(hasWorkspace = true): SlashCommandContext {
  const app = {
    activeWorkspace: hasWorkspace ? { id: 'w1', name: 'demo', path: '/tmp/demo' } : { id: 'w0', name: 'tasks', path: '' },
    chatTarget: { backend: 'builtin' },
    send: async () => true,
    setError: () => {}
  } as unknown as AgentApp
  return { app, running: false }
}

describe('斜线命令表', () => {
  it('插件命令随清单注入；/init 等未知名仍按普通文本发送', () => {
    setPluginCommands([command({ noArgs: true })])
    const ctx = makeContext()
    const names = builtinSlashCommands(ctx).map((c) => c.name)
    expect(names).toContain('git-commit')
    expect(resolveSlashDispatch('/init', builtinSlashCommands(ctx)).kind).toBe('text')
  })

  it('noArgs 命令无参直接执行，需要参数的插件命令缺参时拦截', () => {
    setPluginCommands([
      command({ noArgs: true }),
      command({ name: 'deploy', title: '部署', description: '部署', argsHint: '环境' })
    ])
    const commands = builtinSlashCommands(makeContext())
    expect(resolveSlashDispatch('/git-commit', commands).kind).toBe('run')
    expect(resolveSlashDispatch('/deploy', commands).kind).toBe('reject')
  })

  it('requiresWorkspacePath 在虚拟工作区隐藏；requiresBuiltinAgent 在 ACP 会话隐藏', () => {
    setPluginCommands([
      command({ requiresWorkspacePath: true }),
      command({ name: 'goal', title: '目标', description: '目标', requiresBuiltinAgent: true })
    ])
    const noPath = builtinSlashCommands(makeContext(false))
    expect(noPath.find((c) => c.name === 'git-commit')?.available?.(makeContext(false))).toBe(false)
    expect(noPath.find((c) => c.name === 'goal')?.available?.(makeContext(false))).toBe(true)
    const acp = { app: { ...makeContext().app, chatTarget: { backend: 'acp' } }, running: false } as SlashCommandContext
    expect(noPath.find((c) => c.name === 'goal')?.available?.(acp)).toBe(false)
  })

  it('插件命令展示名跟随界面语言', () => {
    setLanguage('en')
    setPluginCommands([command({
      noArgs: true,
      pluginI18n: { en: { 'command.git-commit.title': 'Commit changes' } }
    })])
    const commandView = builtinSlashCommands(makeContext()).find((c) => c.name === 'git-commit')
    expect(commandView?.displayName).toBe('Commit changes')
  })
})
