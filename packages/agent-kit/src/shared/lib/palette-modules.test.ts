/** 防回归：模块注册只有一个真源；注销撤下全部贡献，旧 disposer 不会误删重新登记的同名模块。 */
import { describe, expect, it, vi } from 'vitest'
import { createPaletteRegistry, retainPaletteStack, prunePaletteCache, type PaletteActions } from './palette-modules'
const actions = {} as PaletteActions

describe('palette module registry', () => {
  it('注册和注销发布稳定快照，注销函数幂等', () => {
    const registry = createPaletteRegistry<null>()
    const listener = vi.fn()
    const stop = registry.subscribe(listener)
    const empty = registry.getSnapshot()
    expect(registry.getSnapshot()).toBe(empty)
    const unregister = registry.register({ id: 'agent', resolve: () => ({ commands: [], providers: [] }) })
    expect(registry.getSnapshot().map(entry => entry.id)).toEqual(['agent'])
    expect(registry.getSnapshot()).not.toBe(empty)
    unregister(); unregister()
    expect(registry.getSnapshot()).toEqual([])
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    registry.register({ id: 'hosts', resolve: () => ({}) })
    expect(listener).toHaveBeenCalledTimes(2)
  })
  it('重复 ID 明确报错，重新注册有新身份，旧注销函数不伤新模块', () => {
    const registry = createPaletteRegistry<null>()
    const module = { id: 'agent', resolve: () => ({}) }
    const old = registry.register(module)
    const token = registry.getSnapshot()[0]!.token
    expect(() => registry.register(module)).toThrow('already registered')
    registry.unregister('agent')
    registry.register(module)
    old()
    expect(registry.getSnapshot()).toHaveLength(1)
    expect(registry.getSnapshot()[0]!.token).not.toBe(token)
  })
  it('注销立即通知生命周期取消，不依赖渲染器重新提交', () => {
    const registry = createPaletteRegistry<null>()
    const remove = registry.register({ id: 'agent', resolve: () => ({}) })
    const entry = registry.getSnapshot()[0]!
    const aborted = vi.fn()
    entry.signal.addEventListener('abort', aborted)
    remove()
    expect(entry.signal.aborted).toBe(true)
    expect(aborted).toHaveBeenCalledOnce()
  })
  it('解析读取最新上下文，注册本身不捕获业务快照', () => {
    const registry = createPaletteRegistry<{ name: string }>()
    registry.register({ id: 'agent', resolve: context => ({ commands: [{ id: 'new', title: context.name, group: 'agent', execute: vi.fn() }] }) })
    const module = registry.getSnapshot()[0]!.module
    expect(module.resolve({ name: 'before' }, actions).commands?.[0]?.title).toBe('before')
    expect(module.resolve({ name: 'after' }, actions).commands?.[0]?.title).toBe('after')
  })
  it('祖先模块注销后退到最近可用父页，缓存仅保留存活数据源', () => {
    const stack = ['root', 'agent', 'hosts', 'agent-child']
    expect(retainPaletteStack(stack, page => page !== 'hosts')).toEqual(['root', 'agent'])
    const cache = new Map([
      [JSON.stringify(['agent', 'query']), { result: { items: [] } }],
      [JSON.stringify(['hosts', 'query']), { result: { items: [] } }],
    ])
    prunePaletteCache(cache, new Set(['hosts']))
    expect([...cache.keys()]).toEqual([JSON.stringify(['hosts', 'query'])])
  })
})
