import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'

/** 不带 preflight；所有选择器只作用于插件内容和它自己的 Portal。不污染宿主样式。 */
const scope = ':where(.fizz-toolbox, .fizz-toolbox-portal)'
const scopedCss = {
  postcssPlugin: 'toolbox-scoped-css',
  OnceExit(root) {
    root.walkRules(rule => {
      for (let parent = rule.parent; parent; parent = parent.parent) if (parent.type === 'atrule' && /keyframes$/.test(parent.name)) return
      if (rule.selector.includes('.fizz-toolbox')) return
      if (rule.selector === ':root, :host' || rule.selector === ':root,\n:host') { rule.selector = scope; return }
      // Tailwind nests pseudo classes and media rules; ampersand selectors already inherit the scope.
      if (rule.selector.includes('&')) return
      rule.selectors = rule.selectors.flatMap(selector => {
        if (/^:(root|host)$/.test(selector)) return [scope]
        // Universal/type selectors cannot follow :where() as a compound selector.
        return /^[.#[:]/.test(selector) ? [`${scope} ${selector}`, `${scope}${selector}`] : [`${scope} ${selector}`]
      })
    })
  },
}
export default defineConfig(async () => {
  const preset = await fizzPluginPreset({ root: import.meta.dirname, splitting: true })
  return {
    ...preset,
    plugins: [{
      // dnd-kit 仍导入 ReactDOM 的旧批处理 API；React 19 自动批处理，宿主缺少此导出时直接调用。
      name: 'toolbox-react-dom-compat', enforce: 'pre',
      resolveId(id) { if (id === 'react-dom') return '\0toolbox-react-dom' },
      load(id) {
        if (id !== '\0toolbox-react-dom') return
        return 'const dom = __FIZZ_HOST__.ReactDOM; export default dom; export const createPortal = dom.createPortal; export const flushSync = dom.flushSync; export const unstable_batchedUpdates = dom.unstable_batchedUpdates ?? ((fn, ...args) => fn(...args));'
      },
    }, ...preset.plugins, tailwindcss()],
    resolve: { alias: ['select', 'dialog', 'popover'].map(name => ({ find: `@fizz/ui/${name}`, replacement: resolve(import.meta.dirname, `src/components/ui/${name}.tsx`) })) },
    css: { postcss: { plugins: [scopedCss] } },
    build: { ...preset.build, target: 'es2022', rollupOptions: {
      ...preset.build.rollupOptions,
      external: id => !['select', 'dialog', 'popover'].some(name => id === `@fizz/ui/${name}`) && preset.build.rollupOptions.external(id),
    } },
  }
})
