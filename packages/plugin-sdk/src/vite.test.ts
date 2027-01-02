/** 防回归：SDK 分包真实构建可按需 import，单文件默认保持兼容；没有 jsxRuntime 的 0.0.52 宿主仍能加载 JSX 插件。只写临时目录，不启动进程。 */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { build } from 'vite'
import { fizzPluginPreset, validateBundle } from './vite.mjs'

let root = ''
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }) })
async function fixture() {
  root = await mkdtemp(join(tmpdir(), 'fizz-split-'))
  await writeFile(join(root, 'plugin.json'), JSON.stringify({ id: 'split-demo' }))
  await writeFile(join(root, 'client.ts'), `export function render() { return import('./heavy').then(m => m.value) }`)
  await writeFile(join(root, 'heavy.ts'), 'export const value = 42')
}

it('可选分包产出入口、白名单清单与按需 chunk，不遗留浏览器原生 import', async () => {
  await fixture()
  await build({ ...await fizzPluginPreset({ root, splitting: true }), configFile: false })
  const code = validateBundle(join(root, 'client.js'), root)
  expect(code).toContain('loadModule')
  const manifest = JSON.parse(await readFile(join(root, 'client.manifest.json'), 'utf8'))
  expect(manifest.version).toBe(1)
  expect(manifest.chunks.length).toBeGreaterThan(1)
  const entry = await readFile(join(root, manifest.entry), 'utf8')
  expect(entry).toContain('__FIZZ_IMPORT__(')
  expect(entry).not.toMatch(/\bimport\s*\(/)
  expect(manifest.chunks.find((chunk: { file: string }) => chunk.file === manifest.entry).imports).toEqual([])
  const dynamic = vi.fn(async () => undefined)
  const exports: { render?: () => Promise<number> } = {}
  new Function('exports', 'require', '__FIZZ_IMPORT__', entry)(exports, () => ({ value: 42 }), dynamic)
  expect(dynamic).not.toHaveBeenCalled()
  expect(await exports.render!()).toBe(42)
  expect(dynamic).toHaveBeenCalledOnce()
  for (const chunk of manifest.chunks) {
    expect(Buffer.byteLength(await readFile(join(root, chunk.file), 'utf8'))).toBe(chunk.bytes)
  }
})

it('默认仍输出单文件，分包切回单文件后移除清单', async () => {
  await fixture()
  await build({ ...await fizzPluginPreset({ root, splitting: true }), configFile: false })
  await build({ ...await fizzPluginPreset({ root }), configFile: false })
  expect(validateBundle(join(root, 'client.js'), root)).not.toContain('loadModule')
  expect(await readdir(root)).not.toContain('client.manifest.json')
})

it('JSX shim 走宿主 jsx-runtime，开发态渲染静态兄弟节点不误报缺失 key', async () => {
  root = await mkdtemp(join(tmpdir(), 'fizz-jsx-'))
  await writeFile(join(root, 'plugin.json'), JSON.stringify({ id: 'jsx-demo' }))
  await writeFile(
    join(root, 'client.tsx'),
    `export function render() { return <ul><li>one</li><li>two</li></ul> }`
  )
  await build({ ...await fizzPluginPreset({ root }), configFile: false })
  const code = validateBundle(join(root, 'client.js'), root)

  let pluginModule: { render: () => React.ReactNode } | undefined
  new Function('window', code)({
    __FIZZ_PLUGIN__: (_id: string, factory: (host: unknown) => { render: () => React.ReactNode }) => {
      pluginModule = factory({
        React,
        ReactDOM,
        jsxRuntime: {
          Fragment: ReactJsxRuntime.Fragment,
          jsx: ReactJsxRuntime.jsx,
          jsxs: ReactJsxRuntime.jsxs,
          jsxDEV: ReactJsxDevRuntime.jsxDEV ?? ReactJsxRuntime.jsx
        },
        ui: {},
        icons: {},
        lib: {}
      })
    }
  })

  function Surface() {
    return pluginModule!.render()
  }

  const errors: string[] = []
  const originalError = console.error
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(' '))
  }
  try {
    expect(renderToString(React.createElement(Surface))).toContain('<li>one</li>')
  } finally {
    console.error = originalError
  }
  expect(errors.filter((line) => line.includes('unique "key" prop'))).toEqual([])
})

it('JSX 插件兼容未提供 jsxRuntime 的 0.0.52 宿主，保留 children 与 key', async () => {
  root = await mkdtemp(join(tmpdir(), 'fizz-legacy-jsx-'))
  await writeFile(join(root, 'plugin.json'), JSON.stringify({ id: 'legacy-jsx' }))
  await writeFile(join(root, 'client.tsx'), `export function render() { return <><span key="stable" data-label="item">legacy</span></> }`)
  await build({ ...await fizzPluginPreset({ root }), configFile: false })
  const code = validateBundle(join(root, 'client.js'), root)
  let render: (() => React.ReactElement<{ children: React.ReactElement }>) | undefined
  new Function('window', code)({
    __FIZZ_PLUGIN__: (_id: string, factory: (host: unknown) => { render: typeof render }) => {
      render = factory({ React, ReactDOM, ui: {}, icons: {}, lib: {} }).render
    }
  })
  const element = render!()
  expect(element.type).toBe(React.Fragment)
  expect(element.props.children.key).toBe('stable')
  expect(renderToString(element)).toContain('<span data-label="item">legacy</span>')
})
