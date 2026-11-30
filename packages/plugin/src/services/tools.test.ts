/** 防止「整表装饰」被改成同步执行 / 顺序反了 / 插件卸载后还在跑（工具意图插件全押在它上面）。 */
import { describe, expect, it } from 'vitest'
import { createAppContext } from '../context'
import { ToolsService } from './tools'

describe('ToolsService.decorate', () => {
  it('按注册顺序依次 await 跑完（后一个拿到前一个的结果）', async () => {
    const ctx = createAppContext('t')
    const tools = new ToolsService(ctx)
    const order: string[] = []
    tools.decorate(async (all) => {
      order.push('first')
      await Promise.resolve()
      return { ...all, first: 1 }
    })
    tools.decorate((all) => {
      order.push('second')
      return { ...all, second: (all as { first: number }).first + 1 }
    })
    expect(await tools.applyDecorators({ tool: {} })).toEqual({ tool: {}, first: 1, second: 2 })
    expect(order).toEqual(['first', 'second'])
  })

  it('插件卸载后不再参与后续装配', async () => {
    const ctx = createAppContext('t')
    const tools = new ToolsService(ctx)
    ctx.set('tools', tools)
    const fork = ctx.plugin({
      name: 'deco',
      apply(c) {
        c.tools.decorate((all) => ({ ...all, injected: true }))
      }
    })
    expect(await tools.applyDecorators({})).toEqual({ injected: true })
    await fork.dispose()
    expect(await tools.applyDecorators({})).toEqual({})
  })
})
