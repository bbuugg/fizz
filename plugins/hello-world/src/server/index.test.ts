// 防止 Hello World 示例工具默认被注册给 Agent，或 enableTools 开关失效。
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import plugin from './index'

const manifestSettings = JSON.parse(readFileSync(new URL('../../plugin.json', import.meta.url), 'utf8')).settings as Array<{ id: string; type: string; default?: unknown }>

function context() {
  const ctx: any = {
    ui: { setting: vi.fn() },
    tools: { register: vi.fn() },
    prompt: { section: vi.fn() },
    hooks: { on: vi.fn() },
    rpc: { handle: vi.fn() },
    storage: { readJson: vi.fn(), writeJson: vi.fn() },
    stream: { emit: vi.fn() },
    ws: { handle: vi.fn() },
    workspace: { label: 'ws', path: '/ws', remote: false, contains: () => false },
    locale: { language: 'zh' },
    conversation: { evidence: () => [] },
    inject: vi.fn((_deps: string[], cb: (c: any) => void) => cb(ctx))
  }
  return ctx
}

describe('Hello World 插件工具开关', () => {
  it('声明 enableTools 设置项，默认关闭且不注册任何工具', () => {
    const ctx = context()
    plugin.apply(ctx, undefined)
    expect(manifestSettings).toContainEqual(
      expect.objectContaining({ id: 'enableTools', type: 'boolean', default: false })
    )
    expect(ctx.tools.register).not.toHaveBeenCalled()
  })

  it('显式关闭 enableTools 时不注册工具', () => {
    const ctx = context()
    plugin.apply(ctx, { enableTools: false })
    expect(ctx.tools.register).not.toHaveBeenCalled()
  })

  it('开启 enableTools 后注册 2 个示例工具', () => {
    const ctx = context()
    plugin.apply(ctx, { enableTools: true })
    expect(ctx.tools.register.mock.calls.map(([name]) => name)).toEqual([
      'hello_world_greet',
      'hello_world_context'
    ])
  })
})
