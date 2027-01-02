// 防止 MCP 工具渐进加载被改坏：阈值开关、deferLoading 保留、检索返回 schema、
// tool_call 分发与边界、提示词函数段、与 tool-intent 的叠加。
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createAppContext,
  HooksService,
  PromptService,
  ToolsService
} from '../../../../../packages/plugin/src'
import { wrapToolsWithHooks } from '../../../../../packages/agent/src/plugins'
import { injectIntent } from '../tool-intent/index'
import plugin, {
  MCP_SEARCH_HINT,
  TOOL_CALL_NAME,
  TOOL_SEARCH_NAME,
  applyToolSearchDeferral,
  searchCatalog,
  type SearchCatalogEntry
} from './index'

const contexts: ReturnType<typeof createAppContext>[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.dispose()
})

type ToolValidate = (value: unknown) => { success: true; value: unknown } | { success: false; error: Error }

interface FakeToolOptions {
  schema?: Record<string, unknown>
  validate?: ToolValidate
  execute?: (input: unknown, options?: unknown) => unknown
}

const fakeTool = (description: string, serverName?: string, options: FakeToolOptions = {}) => ({
  description,
  parameters: options.schema ?? { type: 'object', properties: {} },
  execute: async (input: unknown, opts?: unknown) => {
    const parsed = options.validate?.(input)
    if (parsed && !parsed.success) throw parsed.error
    return options.execute ? options.execute(parsed?.success ? parsed.value : input, opts) : 'ok'
  },
  ...(serverName ? { metadata: { mcpServer: serverName } } : {})
})

type CallableTool = {
  execute: (input: unknown, options?: unknown) => unknown | Promise<unknown>
}

interface SearchOutput {
  tools: Array<{
    name: string
    description?: string
    serverName?: string
    inputSchema?: { properties?: Record<string, unknown>; required?: string[] }
  }>
}

async function runTool(
  tools: Record<string, unknown>,
  name: string,
  input: unknown,
  options?: unknown
): Promise<unknown> {
  const tool = tools[name] as CallableTool
  return await tool.execute(input, options)
}

async function runSearch(
  tools: Record<string, unknown>,
  query: string
): Promise<SearchOutput> {
  return (await runTool(tools, TOOL_SEARCH_NAME, { query })) as SearchOutput
}

async function mount(options: {
  config?: Record<string, unknown>
  mcp?: Record<string, unknown>
  /** 登记 MCP 工具时用的 source（默认 'mcp'；传别的值可验证 metadata 那一路） */
  mcpSource?: string
  /** 在插件挂载前执行（例如先注册 tool-intent 的 decorator） */
  beforePlugin?: (ctx: ReturnType<typeof createAppContext>) => void
}) {
  const ctx = createAppContext('mcp-tool-search-test')
  contexts.push(ctx)
  ctx.set('tools', new ToolsService(ctx))
  ctx.set('prompt', new PromptService(ctx))
  options.beforePlugin?.(ctx)
  // 先挂插件（真实装配里插件挂载顺序不定，装饰器要等到 applyDecorators 才跑）
  ctx.plugin(plugin as unknown as Parameters<typeof ctx.plugin>[0], options.config ?? {})
  ctx.tools.register('read', fakeTool('读取文件'), { origin: 'builtin', source: 'builtin' })
  const mcp = options.mcp ?? {
    browser__navigate: fakeTool('Open a URL in the browser', 'playwright'),
    browser__screenshot: fakeTool('对当前页面截图', 'playwright')
  }
  ctx.tools.registerAll(mcp, { origin: 'plugin', source: options.mcpSource ?? 'mcp' })
  const base = Object.fromEntries(ctx.tools.entries().map((entry) => [entry.name, entry.tool]))
  const tools = await ctx.tools.applyDecorators(base)
  return { ctx, tools, render: () => ctx.prompt.render() }
}

describe('mcp-tool-search 插件', () => {
  it('低于阈值：不延迟任何工具，并把 tool_search / tool_call 摘掉、提示词为空段', async () => {
    const { tools, render } = await mount({ config: { minTools: 12 } })
    expect(tools[TOOL_SEARCH_NAME]).toBeUndefined()
    expect(tools[TOOL_CALL_NAME]).toBeUndefined()
    expect((tools.browser__navigate as { deferLoading?: boolean }).deferLoading).toBeUndefined()
    expect((tools.read as { deferLoading?: boolean }).deferLoading).toBeUndefined()
    expect(await render()).not.toContain(MCP_SEARCH_HINT)
  })

  it('达到阈值：只延迟 MCP 工具，保留 tool_search / tool_call 与内置工具，提示词注入', async () => {
    const { tools, render } = await mount({ config: { minTools: 2 } })
    expect(tools[TOOL_SEARCH_NAME]).toBeDefined()
    expect(tools[TOOL_CALL_NAME]).toBeDefined()
    expect((tools.browser__navigate as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect((tools.browser__screenshot as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect((tools.read as { deferLoading?: boolean }).deferLoading).toBeUndefined()
    expect((tools[TOOL_SEARCH_NAME] as { deferLoading?: boolean }).deferLoading).toBeUndefined()
    expect((tools[TOOL_CALL_NAME] as { deferLoading?: boolean }).deferLoading).toBeUndefined()
    expect(await render()).toContain(MCP_SEARCH_HINT)
  })

  it('注册来源不是 mcp 时，仍靠 metadata.mcpServer 认出 MCP 工具', async () => {
    const { tools } = await mount({ config: { minTools: 2 }, mcpSource: 'server:some-plugin' })
    expect(tools[TOOL_SEARCH_NAME]).toBeDefined()
    expect(tools[TOOL_CALL_NAME]).toBeDefined()
    expect((tools.browser__navigate as { deferLoading?: boolean }).deferLoading).toBe(true)
  })

  it('tool_search 返回命中工具的名称、说明、server 与 inputSchema，且不改变工具表', async () => {
    const { tools } = await mount({
      config: { minTools: 2 },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright', {
          schema: {
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url']
          }
        }),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    const before = Object.keys(tools)
    const result = await runSearch(tools, 'navigate')
    expect(result.tools).toHaveLength(1)
    expect(result.tools[0]).toMatchObject({
      name: 'browser__navigate',
      description: 'Open a URL in the browser',
      serverName: 'playwright',
      inputSchema: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url']
      }
    })
    // 检索后延迟工具仍保持 deferLoading（不走 SDK discovered 那套直接暴露）
    expect((tools.browser__navigate as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect((tools.browser__screenshot as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect(Object.keys(tools)).toEqual(before)
    expect((await runSearch(tools, 'zzz-not-found')).tools).toEqual([])
    expect((await runSearch(tools, '   ')).tools).toEqual([])
  })

  it('单次检索返回数量受 maxResults 限制', async () => {
    const { tools } = await mount({
      config: { minTools: 2, maxResults: 1 },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright'),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    const result = await runSearch(tools, 'browser')
    expect(result.tools).toHaveLength(1)
  })

  it('tool_call 分发到延迟 MCP 工具：透传 arguments 与返回值', async () => {
    const calls: unknown[] = []
    const { tools } = await mount({
      config: { minTools: 2 },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright', {
          schema: {
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url']
          },
          execute: async (input) => {
            calls.push(input)
            return `visited ${(input as { url: string }).url}`
          }
        }),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    const output = await runTool(tools, TOOL_CALL_NAME, {
      name: 'browser__navigate',
      arguments: { url: 'https://example.com' }
    })
    expect(output).toBe('visited https://example.com')
    expect(calls).toEqual([{ url: 'https://example.com' }])
  })

  it('tool_call 参数校验失败时返回错误与 inputSchema，校验通过时用清理后的值执行', async () => {
    const calls: unknown[] = []
    const { tools } = await mount({
      config: { minTools: 2 },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright', {
          schema: {
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url']
          },
          validate: (value) => {
            const args = value as Record<string, unknown>
            if (typeof args.url !== 'string') {
              return { success: false, error: new Error('url must be a string') }
            }
            const { intent: _intent, ...rest } = args
            return { success: true, value: rest }
          },
          execute: async (input) => {
            calls.push(input)
            return 'ok'
          }
        }),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    const invalid = (await runTool(tools, TOOL_CALL_NAME, {
      name: 'browser__navigate',
      arguments: {}
    })) as string
    expect(invalid).toContain('Invalid arguments for "browser__navigate"')
    expect(invalid).toContain('url')
    expect(invalid).toContain('inputSchema')
    expect(calls).toEqual([])

    const valid = await runTool(tools, TOOL_CALL_NAME, {
      name: 'browser__navigate',
      arguments: { url: 'https://example.com', intent: '应该被校验层摘掉' }
    })
    expect(valid).toBe('ok')
    expect(calls).toEqual([{ url: 'https://example.com' }])
  })

  it('tool_call 拒绝内置工具、未知工具、自身与 tool_search', async () => {
    const { tools } = await mount({ config: { minTools: 2 } })
    // 内置工具没有延迟，不能借 tool_call 绕过它自己的闸门
    for (const name of ['read', 'does_not_exist', TOOL_CALL_NAME, TOOL_SEARCH_NAME]) {
      const output = (await runTool(tools, TOOL_CALL_NAME, { name })) as string
      expect(output).not.toBe('ok')
      expect(output).toContain(name)
    }
    expect(await runTool(tools, TOOL_CALL_NAME, {})).toContain('name')
  })

  it('tool_call 目标抛错时带回目标工具名，不吞错', async () => {
    const { tools } = await mount({
      config: { minTools: 2 },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright', {
          execute: async () => {
            throw new Error('boom')
          }
        }),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    const output = (await runTool(tools, TOOL_CALL_NAME, { name: 'browser__navigate' })) as string
    expect(output).toContain('[tool_call failed] browser__navigate')
    expect(output).toContain('boom')
  })

  it('与 tool-intent 按真实顺序叠加：schema 仍注入 intent，检索结果里剔除目标工具的 intent', async () => {
    const { tools } = await mount({
      config: { minTools: 2 },
      beforePlugin: (ctx) => {
        ctx.tools.decorate((all) => injectIntent(all))
      },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright', {
          schema: {
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url']
          }
        }),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    expect((tools.browser__navigate as { deferLoading?: boolean }).deferLoading).toBe(true)
    for (const name of [TOOL_SEARCH_NAME, TOOL_CALL_NAME]) {
      const schema = (tools[name] as {
        parameters?: { properties?: Record<string, unknown> }
      }).parameters
      expect(schema?.properties).toHaveProperty('intent')
    }
    const result = await runSearch(tools, 'navigate')
    const properties = result.tools[0]?.inputSchema?.properties ?? {}
    expect(properties).not.toHaveProperty('intent')
    expect(properties).toHaveProperty('url')
    expect(result.tools[0]?.inputSchema?.required).toEqual(['url'])
  })

  it('tool-intent 注入字段不进入延迟工具的业务参数校验，仍校验并转换业务字段', async () => {
    const execute = vi.fn(async (input: unknown) => input)
    const { tools } = await mount({
      config: { minTools: 1 },
      beforePlugin: ctx => { ctx.tools.decorate(injectIntent) },
      mcp: { browser__navigate: fakeTool('Open a URL', 'playwright', {
        schema: { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'] }, execute
      }) }
    })
    expect(await runTool(tools, TOOL_CALL_NAME, {
      intent: '打开页面', name: 'browser__navigate', arguments: { count: '2' }
    })).toEqual({ count: 2 })
    expect(execute).toHaveBeenCalledOnce()
    expect(execute).toHaveBeenCalledWith({ count: 2 }, undefined)
    expect(await runTool(tools, TOOL_CALL_NAME, { name: 'browser__navigate', arguments: {} }))
      .toContain('Invalid arguments')
    expect(execute).toHaveBeenCalledOnce()
  })

  it('业务 schema 自带的 intent 仍是必填参数，不当作宿主注入字段剔除', async () => {
    const execute = vi.fn(async (input: unknown) => input)
    const { tools } = await mount({
      config: { minTools: 1 },
      beforePlugin: ctx => { ctx.tools.decorate(injectIntent) },
      mcp: { native_intent: fakeTool('Tool with native intent', 'server', {
        schema: { type: 'object', properties: { intent: { type: 'string', description: 'Business intent' } }, required: ['intent'] }, execute
      }) }
    })
    expect(await runTool(tools, TOOL_CALL_NAME, { name: 'native_intent', arguments: {} })).toContain('Invalid arguments')
    expect(execute).not.toHaveBeenCalled()
    expect(await runTool(tools, TOOL_CALL_NAME, { name: 'native_intent', arguments: { intent: 'business' } }))
      .toEqual({ intent: 'business' })
  })

  it('wrapToolsWithHooks 保留 deferLoading 与常驻工具，tool_call 仍能分发', async () => {
    const { ctx, tools } = await mount({
      config: { minTools: 2 },
      mcp: {
        browser__navigate: fakeTool('Open a URL in the browser', 'playwright', {
          execute: async () => 'wrapped-ok'
        }),
        browser__screenshot: fakeTool('对当前页面截图', 'playwright')
      }
    })
    const wrapped = wrapToolsWithHooks(tools, new HooksService(ctx)) as Record<string, unknown>
    expect((wrapped.browser__navigate as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect(wrapped[TOOL_SEARCH_NAME]).toBeDefined()
    expect(wrapped[TOOL_CALL_NAME]).toBeDefined()
    expect(await runTool(wrapped, TOOL_CALL_NAME, { name: 'browser__navigate' })).toBe('wrapped-ok')
  })

  it('searchCatalog：中文子串、英文分词、server 名加权，精确工具名排最前', () => {
    const catalog: SearchCatalogEntry[] = [
      { name: 'browser__navigate', description: 'Open a URL in the browser', serverName: 'playwright' },
      { name: 'browser__screenshot', description: '对当前页面截图', serverName: 'playwright' },
      { name: 'github__create_issue', description: 'Create a new issue', serverName: 'github' }
    ]
    expect(searchCatalog(catalog, '截图')).toEqual(['browser__screenshot'])
    expect(searchCatalog(catalog, 'navigate')[0]).toBe('browser__navigate')
    expect(searchCatalog(catalog, 'github')[0]).toBe('github__create_issue')
    expect(searchCatalog(catalog, 'browser__screenshot')[0]).toBe('browser__screenshot')
    expect(searchCatalog(catalog, '   ')).toEqual([])
    expect(searchCatalog(catalog, 'zzz-not-found')).toEqual([])
  })

  it('applyToolSearchDeferral 纯函数：低于阈值摘掉两个常驻工具，达到阈值延迟全部 MCP 工具并产出 catalog / deferred', async () => {
    const tools = {
      a: fakeTool('a tool', 'srv', {
        schema: { type: 'object', properties: { x: { type: 'string' } } }
      }),
      b: fakeTool('b tool', 'srv'),
      c: fakeTool('c tool', 'srv'),
      [TOOL_SEARCH_NAME]: fakeTool('search'),
      [TOOL_CALL_NAME]: fakeTool('call')
    }
    const below = await applyToolSearchDeferral(
      { a: tools.a, b: tools.b, [TOOL_SEARCH_NAME]: tools[TOOL_SEARCH_NAME] },
      { mcpNames: new Set(['a', 'b']), minTools: 3 }
    )
    expect(below.active).toBe(false)
    expect(below.tools[TOOL_SEARCH_NAME]).toBeUndefined()
    expect(below.tools[TOOL_CALL_NAME]).toBeUndefined()
    expect(below.catalog).toEqual([])
    expect(below.deferred).toEqual({})

    const active = await applyToolSearchDeferral(tools, {
      mcpNames: new Set(['a', 'b', 'c']),
      minTools: 2
    })
    expect(active.active).toBe(true)
    expect(active.tools[TOOL_SEARCH_NAME]).toBeDefined()
    expect(active.tools[TOOL_CALL_NAME]).toBeDefined()
    expect((active.tools.a as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect((active.tools.b as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect((active.tools.c as { deferLoading?: boolean }).deferLoading).toBe(true)
    expect(active.catalog.map((entry) => entry.name)).toEqual(['a', 'b', 'c'])
    expect(active.catalog[0]?.inputSchema).toHaveProperty('properties.x')
    expect(Object.keys(active.deferred).sort()).toEqual(['a', 'b', 'c'])
  })

  it('applyToolSearchDeferral 是纯函数：未命中阈值且不含常驻工具时原样返回', async () => {
    const tools = { read: fakeTool('读取文件') }
    const result = await applyToolSearchDeferral(tools, { mcpNames: new Set(), minTools: 2 })
    expect(result.active).toBe(false)
    expect(result.tools).toBe(tools)
    expect(result.catalog).toEqual([])
  })
})
