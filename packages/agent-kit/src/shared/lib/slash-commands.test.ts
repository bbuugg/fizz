/**
 * 内置斜线命令的行为。
 *
 * `/git-commit` 防的是两件事：提交信息**只由模型生成**，所以命令必须是不带参数的
 * 形状直接就跑（不能被「缺参数」拦下），且提示词里要有「看 status / diff / log」与
 * 「不 push」这些边界。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '@fizz/i18n'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  builtinSlashCommands,
  resolveSlashDispatch,
  type SlashCommandContext
} from './slash-commands'

afterEach(() => setLanguage('zh'))

/** 造一个只带命令用到的几块的 app：`send` / `setError` / `activeWorkspace` */
function makeContext(hasWorkspace = true): {
  ctx: SlashCommandContext
  send: ReturnType<typeof vi.fn>
  setError: ReturnType<typeof vi.fn>
} {
  const send = vi.fn(async () => true)
  const setError = vi.fn()
  const app = {
    activeWorkspace: hasWorkspace ? { id: 'w1', name: 'demo', path: '/tmp/demo' } : null,
    send,
    setError
  } as unknown as AgentApp
  return { ctx: { app, running: false }, send, setError }
}

/** 让 `void runGitCommit(...)` 里的 await 走完 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('内置命令表', () => {
  it('提供 /goal 与 /git-commit；/init 仍按普通文本发送', () => {
    const { ctx } = makeContext()
    const names = builtinSlashCommands(ctx).map((c) => c.name)
    expect(names).toEqual(['goal', 'git-commit'])
    // 名字不在表里 = 不拦：`/init` 现在就是一句普通正文
    expect(resolveSlashDispatch('/init', builtinSlashCommands(ctx)).kind).toBe('text')
  })
})

describe('/git-commit', () => {
  it('无参也能跑（不拦「缺参数」），让模型看改动生成提交信息', async () => {
    const { ctx, send } = makeContext()
    const command = builtinSlashCommands(ctx).find((c) => c.name === 'git-commit')
    expect(command).toBeDefined()

    // 分发层不能因为「没参数」把它 reject —— 这条命令本来就不收参数
    const outcome = resolveSlashDispatch('/git-commit', builtinSlashCommands(ctx))
    expect(outcome.kind).toBe('run')

    command?.run(ctx, '')
    await flush()

    expect(send).toHaveBeenCalledTimes(1)
    const prompt = String(send.mock.calls[0]?.[0] ?? '')
    expect(prompt).toContain('git status')
    expect(prompt).toContain('git log')
    expect(prompt).toContain('Generate the commit message from the changes')
    expect(prompt).toContain('Do not push')
  })

  it('commit prompt stays English while the command label follows the interface language', async () => {
    setLanguage('en')
    const { ctx, send } = makeContext()
    const command = builtinSlashCommands(ctx).find((c) => c.name === 'git-commit')
    expect(command?.displayName).toBe('Commit changes')

    command?.run(ctx, '')
    await flush()

    expect(send).toHaveBeenCalledTimes(1)
    const prompt = String(send.mock.calls[0]?.[0] ?? '')
    expect(prompt).toContain('write the message in English')
    expect(prompt).not.toContain('为当前工作区')
  })

  it('没有磁盘目录时报错，不发消息', async () => {
    const { ctx, send, setError } = makeContext(false)
    const command = builtinSlashCommands(ctx).find((c) => c.name === 'git-commit')

    command?.run(ctx, '')
    await flush()

    expect(send).not.toHaveBeenCalled()
    expect(setError).toHaveBeenCalledTimes(1)
  })
})
