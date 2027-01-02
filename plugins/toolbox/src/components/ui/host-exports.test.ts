// 防回归：外部宿主 UI 的 export * 在 IIFE 中可能生成运行时 require，导致整个插件加载失败。
// 构建实际适配器并执行注册工厂验证；宿主提供独立 JSX runtime，不用 createElement 假冒。
// 只创建 React 元素，不启动浏览器、不挂载 DOM。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as React from 'react'
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { build } from 'vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'

let root = ''
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })
it('适配器从宿主取得组件，无需同步 require SDK 模块', async () => {
  root = await mkdtemp(join(tmpdir(), 'fizz-toolbox-ui-'))
  await writeFile(join(root, 'plugin.json'), JSON.stringify({ id: 'toolbox-ui-test' }))
  const source = (name: string) => JSON.stringify(fileURLToPath(new URL(`./${name}.tsx`, import.meta.url)))
  await writeFile(join(root, 'client.ts'), `
    import * as select from ${source('select')};
    import * as dialog from ${source('dialog')};
    import * as popover from ${source('popover')};
    export function render() { return { select, dialog, popover }; }
  `)
  await build({ ...await fizzPluginPreset({ root }), configFile: false, logLevel: 'silent' })
  const code = await readFile(join(root, 'client.js'), 'utf8')
  const ui = {
    Select: () => null, SelectContent: () => null,
    Dialog: () => null, DialogContent: () => null,
    Popover: () => null, PopoverContent: () => null,
  }
  let registered: { render(): Record<string, Record<string, (...args: any[]) => any>> } | undefined
  const host = {
    ui,
    lib: { cn: (...values: unknown[]) => values.filter(Boolean).join(' ') },
    React,
    jsxRuntime: {
      Fragment: ReactJsxRuntime.Fragment,
      jsx: vi.fn(ReactJsxRuntime.jsx),
      jsxs: vi.fn(ReactJsxRuntime.jsxs),
      jsxDEV: vi.fn(ReactJsxDevRuntime.jsxDEV ?? ReactJsxRuntime.jsx),
    },
  }
  new Function('window', 'require', code)({
    __FIZZ_PLUGIN__: (_id: string, factory: (host: unknown) => typeof registered) => { registered = factory(host) },
  }, (id: string) => { throw new Error(`Unexpected synchronous require: ${id}`) })
  const adapters = registered!.render()
  expect(adapters.select!.Select).toBe(ui.Select)
  expect(adapters.dialog!.Dialog).toBe(ui.Dialog)
  expect(adapters.popover!.Popover).toBe(ui.Popover)
  const content = adapters.select!.SelectContent!({ className: 'custom', position: 'popper', sideOffset: 4 })
  expect(React.isValidElement(content)).toBe(true)
  expect(content.type).toBe(ui.SelectContent)
  expect(content.props.className).toBe('fizz-toolbox-portal custom')
  expect(content.props.sideOffset).toBe(4)
  expect(content.props).not.toHaveProperty('position')
  expect(adapters.dialog!.DialogContent!({}).type).toBe(ui.DialogContent)
  expect(adapters.popover!.PopoverContent!({}).type).toBe(ui.PopoverContent)
  // Vite 按构建环境选择 jsx / jsxs / jsxDEV，三种入口都必须委托给宿主。
  expect(host.jsxRuntime.jsx.mock.calls.length + host.jsxRuntime.jsxs.mock.calls.length +
    host.jsxRuntime.jsxDEV.mock.calls.length).toBe(3)
}, 30_000)
