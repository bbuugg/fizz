/** 防回归：合并后各模块按配置装配/卸载，远端边界在调用期生效，容器不重复注入宿主提示词。 */
import { describe, expect, it, vi } from 'vitest'
import { asSchema, jsonSchema } from 'ai'
import { createAppContext, HooksService, PromptService, RpcService, ToolsService, WorkspaceService, withPluginCallContext } from '@fizz/plugin'
import plugin from './server'
import containerPlugin from './container'
import { moduleIds, type EnhancementConfig } from './config'

const reads = vi.hoisted(() => ({ project: vi.fn(), memory: vi.fn() }))
vi.mock('./modules/context-injection/project-doc', async importOriginal => ({
  ...await importOriginal<typeof import('./modules/context-injection/project-doc')>(),
  readProjectDoc: reads.project,
}))
vi.mock('./modules/context-injection/memory-index', async importOriginal => ({
  ...await importOriginal<typeof import('./modules/context-injection/memory-index')>(),
  renderMemoryIndex: reads.memory,
}))

function context() {
  const ctx = createAppContext('enhancements-test')
  ctx.set('tools', new ToolsService(ctx))
  ctx.set('prompt', new PromptService(ctx))
  ctx.set('hooks', new HooksService(ctx))
  ctx.set('rpc', new RpcService(ctx))
  ctx.set('workspace', new WorkspaceService(ctx))
  return ctx
}
const allOff = Object.fromEntries(moduleIds.map(id => [`${id}.enabled`, false]))

describe('Agent 增强装配', () => {
  it('关闭全部模块时不注册工具、提示词、命令或步骤提醒', async () => {
    const ctx = context()
    try {
      await ctx.plugin(plugin, allOff).ready
      expect(await ctx.tools.applyDecorators(ctx.tools.build())).toEqual({})
      expect(await ctx.prompt.render()).toBe('')
      expect(ctx.rpc.methods()).toEqual([])
      expect(ctx.hooks.waterfall('step:context', [{ usedSteps: 5, maxSteps: 6, elapsedMs: 0 }], () => '')).toBe('')
    } finally { await ctx.dispose() }
  })

  it('关闭模块时不移除其它插件注册的同名远端工具', async () => {
    const ctx = context()
    const external = { execute: async () => 'external' }
    ctx.tools.register('memory', external, { pluginId: 'external' })
    try {
      await ctx.plugin(plugin, allOff).ready
      await withPluginCallContext({ workspace: { path: '/remote/project', remote: true } }, async () => {
        expect(await ctx.tools.applyDecorators(ctx.tools.build())).toEqual({ memory: external })
      })
    } finally { await ctx.dispose() }
  })

  it('只开启待办时沿用自定义配置和前端插件身份，卸载会回收注册', async () => {
    const ctx = context()
    try {
      const fork = ctx.plugin(plugin, { ...allOff, 'todowrite.enabled': true, 'todowrite.planningPrompt': '自定义规划', 'todowrite.toolDescription': '自定义描述' })
      await fork.ready
      expect(ctx.tools.entries()).toMatchObject([{ name: 'todowrite', tool: { description: '自定义描述' }, registration: { pluginId: 'agent-enhancements' } }])
      expect(await ctx.prompt.render()).toBe('自定义规划')
      expect(ctx.rpc.methods()).toEqual([])
      await fork.dispose()
      expect(ctx.tools.entries()).toEqual([])
      expect(await ctx.prompt.render()).toBe('')
    } finally { await ctx.dispose() }
  })

  it('同一长驻运行时切换到远端时只留下时间感知，返回本地后恢复', async () => {
    reads.project.mockClear()
    reads.memory.mockClear()
    const ctx = context()
    const original = { inputSchema: jsonSchema({ type: 'object', properties: {} }), execute: async () => 'ok' }
    ctx.tools.register('work', original)
    const config: EnhancementConfig = { 'context-injection.prompt': '本地约定' }
    try {
      await ctx.plugin(plugin, config).ready
      await withPluginCallContext({ workspace: { path: '/remote/project', remote: true } }, async () => {
        expect(await ctx.tools.applyDecorators(ctx.tools.build())).toEqual({ work: original })
        expect(await ctx.prompt.render()).toBe('')
        expect(ctx.hooks.waterfall('tool:annotate', [{ toolName: 'work', inputText: '{"intent":"本地意图"}' }], () => ({}))).toEqual({})
        expect(ctx.hooks.waterfall('step:context', [{ usedSteps: 5, maxSteps: 6, elapsedMs: 0 }], () => '')).toContain('last step')
        await expect(ctx.rpc.invoke('commit', {})).rejects.toThrow('仅支持本地工作区')
      })
      expect(reads.project).not.toHaveBeenCalled()
      expect(reads.memory).not.toHaveBeenCalled()
      await withPluginCallContext({ workspace: { path: '/local/project' } }, async () => {
        const tools = await ctx.tools.applyDecorators(ctx.tools.build())
        expect(tools).toHaveProperty('todowrite')
        expect(tools).toHaveProperty('memory')
        const work = tools.work as { inputSchema: Parameters<typeof asSchema>[0] }
        expect((await asSchema(work.inputSchema).jsonSchema).properties).toHaveProperty('intent')
      })
    } finally { await ctx.dispose() }
  })

  it('容器只装配受支持模块，关闭单项不影响其它项且不重复注册上下文', async () => {
    const ctx = context()
    try {
      await ctx.plugin(containerPlugin, { 'tool-intent.enabled': false, 'todowrite.planningPrompt': '容器规划' }).ready
      expect(ctx.tools.entries().map(entry => entry.name)).toEqual(['todowrite'])
      expect(await ctx.prompt.render()).toBe('容器规划')
      expect(ctx.rpc.methods()).toEqual([])
      expect(ctx.hooks.waterfall('step:context', [{ usedSteps: 5, maxSteps: 6, elapsedMs: 0 }], () => '')).toContain('last step')
    } finally { await ctx.dispose() }
  })
})
