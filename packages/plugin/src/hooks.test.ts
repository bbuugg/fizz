/** 防止可选插件 hook 抛错打断会话；around 的 next 绝不能因兜底被执行两次。 */
import { describe, expect, it, vi } from 'vitest'
import { createAppContext } from './context'
import { HooksService } from './hooks'

describe('HooksService failure boundary', () => {
  it('同步 hook 失败保留下游结果，不重复执行 next', () => {
    const ctx = createAppContext()
    vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const hooks = new HooksService(ctx)
    const fallback = vi.fn(() => 'original')
    hooks.on('prompt:render', (...args) => { (args.at(-1) as () => unknown)(); throw new Error('bad plugin') })
    expect(hooks.waterfall('prompt:render', ['original'], fallback)).toBe('original')
    expect(fallback).toHaveBeenCalledOnce()
  })
  it('异步 hook 自身失败后继续下游；下游真实错误不被吞掉', async () => {
    const ctx = createAppContext()
    vi.spyOn(ctx.logger, 'warn').mockImplementation(() => {})
    const hooks = new HooksService(ctx)
    hooks.on('tool:result', async () => { throw new Error('bad plugin') })
    expect(await hooks.waterfallAsync('tool:result', ['tool', 'output'], (...args) => args[1])).toBe('output')
    await expect(hooks.waterfallAsync('tool:result', [], () => { throw new Error('real downstream') })).rejects.toThrow('real downstream')
  })
})
