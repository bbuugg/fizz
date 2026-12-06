/**
 * 这条测试在防什么回归：**`webToolsPlugin` 只挂 `web_fetch`，且与浏览器运行时无关**。
 *
 * `screenshot` 工具已经移除；如果哪天又往这个插件里塞一个「依赖无头浏览器才能用」的工具，
 * 症状和从前一样：没装运行时也照样挂上去，每次调用回一句「请先去设置里装」，白占 schema
 * 与步数，模型还会反复试。`web_fetch` 相反：永远挂（fetch 引擎不需要浏览器），
 * 要不要暴露 `engine` 由它自己判（见 tools 包的 web-fetch.test.ts）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context, PluginObject } from '@fizz/plugin'
import { HOOKS, HooksService, createAppContext } from '@fizz/plugin'

const runtime = vi.hoisted(() => ({ installed: false }))

vi.mock('@fizz/tools', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fizz/tools')>()
  return {
    ...actual,
    browserRuntimeInfo: () => ({ installed: runtime.installed }),
    // 真 builder 会拉 playwright 类型 / turndown；这里只关心「挂没挂」，替成占位对象
    buildWebFetchTool: () => ({ web_fetch: { description: 'web_fetch' } })
  }
})

import { webToolsPlugin, wrapToolsWithHooks } from './plugins'

/** 收集插件 apply 期间实际登记的工具名（挂载判据只体现在这一处） */
function mounted(plugin: PluginObject): string[] {
  const names: string[] = []
  const ctx = {
    tools: {
      registerAll: (tools: Record<string, unknown>) => {
        names.push(...Object.keys(tools))
      }
    }
  }
  plugin.apply(ctx as unknown as Context, undefined)
  return names
}

describe('webToolsPlugin 的挂载判据', () => {
  beforeEach(() => {
    runtime.installed = false
  })

  it('没装浏览器运行时：只挂 web_fetch', () => {
    expect(mounted(webToolsPlugin(''))).toEqual(['web_fetch'])
  })

  it('装了浏览器运行时：仍然只挂 web_fetch（不再有 screenshot）', () => {
    runtime.installed = true
    expect(mounted(webToolsPlugin(''))).toEqual(['web_fetch'])
  })
})

/**
 * `tool:result` 是**异步** waterfall，而且要把本次入参带给监听器 —— 子目录规则靠这两点
 * 才能现读文件、认出「刚读的是哪个路径」。同步 waterfall 会拿到 Promise 当结果，
 * 监听器里的 await 也不会被等：症状是规则偶尔丢、偶尔把 `[object Promise]` 拼进正文。
 */
describe('wrapToolsWithHooks 的 tool:result', () => {
  it('await 异步监听器，并把入参传给监听器', async () => {
    const ctx = createAppContext('hooks-test')
    const hooks = new HooksService(ctx)
    ctx.on(HOOKS.toolResult, async (toolName, _output, input, next) => {
      // 让出一次事件循环：同步实现会把还没跑完的 Promise 当成结果返回
      await new Promise((resolve) => setTimeout(resolve, 0))
      const out = (await (next as () => Promise<unknown>)()) as string
      const path = (input as { path?: string }).path ?? ''
      return `${out}|${path}|${toolName}`
    })
    const wrapped = wrapToolsWithHooks(
      { read: { execute: async (input: { path: string }) => `out:${input.path}` } },
      hooks
    )

    const result = await (
      wrapped.read as { execute(input: unknown): Promise<unknown> }
    ).execute({ path: 'a.ts' })

    expect(result).toBe('out:a.ts|a.ts|read')
  })
})
