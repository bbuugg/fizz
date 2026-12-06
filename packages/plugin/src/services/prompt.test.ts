// 防的回归：
// 1. 函数段（每轮现读的项目规则）没被求值就被当成空段 / 被拼成 "[object Promise]"；
// 2. 求值顺序没按 priority 走（项目规则跑到工具提示或用户长期约定后面）；
// 3. 函数段返回空串时留下一个空段落（提示词里多两个换行，前缀缓存白丢）。
import { describe, expect, it } from 'vitest'
import { createAppContext } from '../context'
import { PromptService } from './prompt'

describe('PromptService.render', () => {
  it('按 priority 升序拼接，同序按注册先后', async () => {
    const ctx = createAppContext('t')
    const prompt = new PromptService(ctx)
    prompt.section('user', '用户约定', { priority: 100 })
    prompt.section('builtin', '内置', { priority: 0 })
    prompt.section('tool', '工具提示', { priority: 10 })

    expect(await prompt.render()).toBe('内置\n\n工具提示\n\n用户约定')
  })

  it('函数段在 render 时求值（可异步），且能取到最新的外部状态', async () => {
    const ctx = createAppContext('t')
    const prompt = new PromptService(ctx)
    let doc: string | null = '第一版规则'
    prompt.section('project-doc', async () => doc ?? '', { priority: 1 })

    expect(await prompt.render()).toBe('第一版规则')
    doc = '第二版规则'
    expect(await prompt.render()).toBe('第二版规则')
  })

  it('函数段返回空串 / 空白的段不参与拼接', async () => {
    const ctx = createAppContext('t')
    const prompt = new PromptService(ctx)
    prompt.section('builtin', '内置', { priority: 0 })
    prompt.section('project-doc', () => '', { priority: 1 })
    prompt.section('blank', () => '   \n', { priority: 2 })

    expect(await prompt.render()).toBe('内置')
  })

  it('同名覆盖后只剩最后一份', async () => {
    const ctx = createAppContext('t')
    const prompt = new PromptService(ctx)
    prompt.section('project-doc', '旧规则', { priority: 1 })
    prompt.section('project-doc', '新规则', { priority: 1 })

    expect(await prompt.render()).toBe('新规则')
  })
})
