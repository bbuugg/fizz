/**
 * 插件前端构建的共享 Vite preset（宿主契约的唯一实现处）。
 *
 * 两份消费方：
 * 1. 仓库内的 `scripts/build-plugin-client.mjs`（批量构建）；
 * 2. 插件自己的 `vite.config.ts`：
 *
 * ```ts
 * import { defineConfig } from 'vite'
 * import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'
 *
 * export default defineConfig(() => fizzPluginPreset({ root: import.meta.dirname }))
 * ```
 *
 * 默认把普通 React 源码打成宿主能直接 `new Function` 执行的单文件 `client.js`；
 * `splitting: true` 则额外输出清单与 CJS chunk，由宿主通过鉴权 API / IPC 按需加载。
 * 默认模式：
 * - 单文件 IIFE，无顶层 `import` / `export`；
 * - `react` / `react-dom` / `cn` / `MonacoEditor` / `useDragResize` 映射到宿主注入的
 *   `host`；整个 `@fizz/ui`（根入口与子路径）与 `lucide-react` 作为外部模块分别接到
 *   `host.ui` / `host.icons` 命名空间，不重复打包 React / UI / 图标，也不需要逐个组件
 *   维护映射表；
 * - 其它 npm 依赖（如 `three`）正常从插件根 `node_modules` 解析并打进产物；
 * - CSS 自动内联成 `host.injectStyle('<css>')`；
 * - 顶层同步注册 `window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => ...)`；
 * - 构建产物先落 `.build/`，校验通过后再写成插件根的 `client.js`。
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { reactNames, rechartsNames } from './host-exports.mjs'
import { splitBundlePlugin, validateSplitBundle } from './split-bundle.mjs'

/**
 * `@fizz/ui` 整包（根入口与任意子路径）都走宿主注入的命名空间对象，**不逐个组件维护映射**：
 * 宿主 `host.ui` 就是 `import('@fizz/ui')` 的完整命名空间（见 plugin-client.ts），
 * 插件里 `import { Button } from '@fizz/ui'` 或旧的 `@fizz/ui/button` 都解析成
 * `__FIZZ_HOST_UI__.Button`；新增组件只要从 `packages/ui/src/index.ts` 导出即可。
 */
export const HOST_UI_GLOBAL = '__FIZZ_HOST_UI__'

export function isHostUiModule(id) {
  return id === '@fizz/plugin-sdk/components' || id.startsWith('@fizz/plugin-sdk/components/') || id === '@fizz/ui' || id.startsWith('@fizz/ui/')
}

/**
 * 图标同理：`lucide-react` 整包走宿主注入的 `host.icons`（完整命名空间），
 * 插件用任意图标都不需要另装依赖，也不必维护常用图标白名单。
 */
export const HOST_ICONS_GLOBAL = '__FIZZ_HOST_ICONS__'

export function isHostIconModule(id) {
  return id === 'lucide-react'
}

/** Vite lib 构建的 external / globals：把 @fizz/ui 与 lucide-react 接到宿主命名空间对象上 */
export const PLUGIN_ROLLUP_OPTIONS = {
  external: (id) => isHostUiModule(id) || isHostIconModule(id),
  output: {
    globals: (id) => {
      if (isHostUiModule(id)) return HOST_UI_GLOBAL
      if (isHostIconModule(id)) return HOST_ICONS_GLOBAL
      return id
    }
  }
}

/** 生成 recharts shim：所有导出都指向宿主那一份 recharts（与宿主图表组件同一实例） */
function rechartsShimCode(names) {
  const lines = ['const __Recharts = __FIZZ_HOST__.Recharts;', 'export default __Recharts;']
  for (const name of names) {
    lines.push(`export const ${name} = __Recharts.${name};`)
  }
  return lines.join('\n')
}

/** 生成 React 模块 shim：所有导出都指向宿主那一份 React */
function reactShimCode(names) {
  const lines = ['const __R = __FIZZ_HOST__.React;', 'export default __R;']
  for (const name of names) {
    lines.push(`export const ${name} = __R.${name};`)
  }
  return lines.join('\n')
}

/**
 * 生成 JSX runtime shim（自动 JSX 转换用；不用打包一份 react/jsx-runtime）
 *
 * 优先直接委托宿主那份 `jsx-runtime`，不要在新宿主拿 `React.createElement` 模拟：
 * 插件构建固定按生产模式压缩，`createElement` 不会像开发版 `jsxs` 那样把静态
 * children 数组里的元素逐个标记为已校验；宿主是开发构建时，这些元素经过
 * Base UI 等组件重排成列表后会误报缺失 key。
 * 0.0.52 等旧宿主尚未提供 jsxRuntime，保留 createElement 回退以兼容 SDK 声明的最低版本。
 */
function jsxRuntimeShimCode() {
  return `const __R = __FIZZ_HOST__.React;
function legacyJsx(type, props, key) {
  const { children, key: propsKey, ...rest } = props || {};
  const resolvedKey = key === undefined ? propsKey : key;
  if (resolvedKey !== undefined) rest.key = resolvedKey;
  return children === undefined ? __R.createElement(type, rest) : __R.createElement(type, rest, children);
}
function legacyJsxs(type, props, key) {
  const { children, key: propsKey, ...rest } = props || {};
  const resolvedKey = key === undefined ? propsKey : key;
  if (resolvedKey !== undefined) rest.key = resolvedKey;
  return Array.isArray(children) ? __R.createElement(type, rest, ...children) : legacyJsx(type, props, key);
}
const __J = __FIZZ_HOST__.jsxRuntime || { Fragment: __R.Fragment, jsx: legacyJsx, jsxs: legacyJsxs, jsxDEV: legacyJsx };
export const Fragment = __J.Fragment;
export const jsx = __J.jsx;
export const jsxs = __J.jsxs;
export const jsxDEV = __J.jsxDEV || __J.jsx;`
}

/** 生成 ReactDOM shim（只暴露宿主那一份） */
function reactDomShimCode() {
  return `const __RD = __FIZZ_HOST__.ReactDOM;
export default __RD;
export const createPortal = __RD.createPortal;
export const flushSync = __RD.flushSync;
export const version = __RD.version;`
}

/** 生成 `@fizz/agent-kit/shared/lib/utils` 的 shim */
function hostCnShimCode() {
  return 'export const cn = __FIZZ_HOST__.lib.cn;'
}

// 外链必须复用宿主单例，不能把 agent-client 打进插件后拿到一份未初始化的 host。
function hostUtilsShimCode() {
  return `${hostCnShimCode()}\nexport const openExternal = __FIZZ_HOST__.lib.openExternal;\nexport const triggerBlobDownload = __FIZZ_HOST__.lib.triggerBlobDownload;`
}

/**
 * Vite 插件：把 React / ReactDOM / `@fizz/ui/*` / `cn` 的 import 指到虚拟 shim 模块。
 *
 * shim 里引用的 `__FIZZ_HOST__` 由构建产物最外层的
 * `window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => {...})` 提供。
 */
export async function hostShimPlugin() {
  const shims = new Map([
    ['react', reactShimCode(reactNames)],
    ['react/jsx-runtime', jsxRuntimeShimCode()],
    ['react/jsx-dev-runtime', jsxRuntimeShimCode()],
    ['react-dom', reactDomShimCode()],
    ['@fizz/plugin-sdk/utils', hostUtilsShimCode()],
    ['@fizz/agent-kit/shared/lib/utils', hostCnShimCode()],
    [
      '@fizz/agent-kit/features/files/MonacoEditor',
      'const __M = __FIZZ_HOST__.MonacoEditor;\nexport default __M;'
    ],
    [
      '@fizz/agent-kit/shared/components/ResizeHandle',
      'export const useDragResize = __FIZZ_HOST__.useDragResize;'
    ],
    [
      '@fizz/agent-kit/shared/components/SegmentedToggle',
      'export const SegmentedToggle = __FIZZ_HOST__.SegmentedToggle;'
    ]
  ])
  shims.set('recharts', rechartsShimCode(rechartsNames))
  const prefix = '\0fizz-host:'
  return {
    name: 'fizz-plugin-host-shims',
    enforce: 'pre',
    resolveId(id) {
      if (shims.has(id)) return prefix + id
      return null
    },
    load(id) {
      if (!id.startsWith(prefix)) return null
      const key = id.slice(prefix.length)
      return shims.get(key) ?? null
    }
  }
}

export function readPluginId(dir) {
  const file = join(dir, 'plugin.json')
  if (!existsSync(file)) throw new Error(`缺少 plugin.json（${file}）`)
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  const id = typeof manifest?.id === 'string' ? manifest.id.trim() : ''
  if (!id) throw new Error(`plugin.json 里缺少 id（${file}）`)
  return id
}

/** 校验产物满足宿主的加载约束 */
export function validateBundle(file, label) {
  if (!existsSync(file)) throw new Error(`${label}：没有产出 client.js`)
  const code = readFileSync(file, 'utf8')
  const leaked = code.match(/^\s*(import|export)\s/m)
  if (leaked) {
    throw new Error(
      `${label}：产物里有 import/export，无法进 new Function。修改源码或打包配置后再试`
    )
  }
  if (!code.includes('__FIZZ_PLUGIN__')) {
    throw new Error(
      `${label}：产物里没有调用 window.__FIZZ_PLUGIN__(...)（自定义构建需要自己写这层外壳，见 SKILL 3.7）`
    )
  }
  validateSplitBundle(dirname(file), code)
  return code
}

/** 套上宿主契约外壳：`window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => { ...; return module })` */
export function wrapBundle(id, code, css) {
  const lines = [
    `/* 由 @fizz/plugin-sdk/vite 生成，别手改 —— 改插件前端源码 */`,
    `window.__FIZZ_PLUGIN__(${JSON.stringify(id)}, (__FIZZ_HOST__) => {`
  ]
  if (css) lines.push(`  __FIZZ_HOST__.injectStyle(${JSON.stringify(css)});`)
  lines.push(
    `  var ${HOST_UI_GLOBAL} = __FIZZ_HOST__.ui;`,
    `  var ${HOST_ICONS_GLOBAL} = __FIZZ_HOST__.icons;`,
    code,
    `  var __m = __fizzModule;`,
    `  if (__m && typeof __m.render !== 'function' && __m.default) {`,
    `    __m = typeof __m.default === 'function' ? { render: __m.default } : __m.default;`,
    `  }`,
    `  if (!__m || typeof __m.render !== 'function') {`,
    `    throw new Error(${JSON.stringify(`插件「${id}」的前端入口需要 export 一个 render(surfaceId, ctx) 函数`)});`,
    `  }`,
    `  return __m;`,
    `});`
  )
  return lines.join('\n')
}

/**
 * 把 Vite 的 `.build/` 产物收口成插件根的 `client.js`。
 *
 * 只在 writeBundle 成功写盘后收口，避免构建失败时误读上一次的中间产物。
 */
function fizzPluginWrapPlugin({ id, root }) {
  const outDir = join(root, '.build')
  return {
    name: 'fizz-plugin-wrap',
    writeBundle(_options, bundle) {
      const chunk = bundle['client.js']
      if (chunk?.type !== 'chunk' || !chunk.exports.some(name => name === 'render' || name === 'default')) {
        throw new Error(`${root} 的前端入口必须导出 render 或默认导出`)
      }
      const extra = Object.keys(bundle).filter(name => name !== 'client.js' && name !== 'client.css')
      if (extra.length) throw new Error(`插件必须是单文件，请内联额外资源：${extra.join('、')}`)
      /*
       * 单文件产物只允许宿主注入的 `@fizz/ui` / `lucide-react` 两个外部模块。
       * 其它外部依赖（例如没装依赖时的 `three`）会被 Rollup 当成全局变量参数传进去
       * （`(function(..., three){...})(..., three)`），在浏览器里一执行就 `ReferenceError`，
       * 而 unresolved import 的报错发生在 writeBundle 之后 —— 不拦的话坏产物会先落盘。
       */
      const unresolved = chunk.imports.filter(name => !isHostUiModule(name) && !isHostIconModule(name))
      if (unresolved.length) {
        throw new Error(
          `${root} 的前端产物引用了没打进包的外部模块：${unresolved.join('、')}` +
            '（先在插件目录安装依赖再构建；单文件产物只允许宿主提供的 @fizz/ui 与 lucide-react）'
        )
      }
      const code = chunk.code
      const css = bundle['client.css']?.source?.toString() ?? ''
      const finalCode = wrapBundle(id, code, css)
      const outFile = join(root, 'client.js')
      // 从分包切回单文件时不能留下旧清单，让宿主误判加载格式。
      rmSync(join(root, 'client.manifest.json'), { force: true })
      rmSync(join(root, 'client-chunks'), { recursive: true, force: true })
      writeFileSync(outFile, finalCode)
      validateBundle(outFile, root)
      rmSync(outDir, { recursive: true, force: true })
      console.log(
        `built ${join(root, 'client.js')} (${(finalCode.length / 1024).toFixed(1)} KB${
          css ? `, css ${(css.length / 1024).toFixed(1)} KB` : ''
        })`
      )
    }
  }
}

/**
 * 插件自己的 Vite 配置 preset。
 *
 * 返回完整的异步 Vite 配置。
 * `root` 传插件目录（`import.meta.dirname`）；`id` 缺省从 `<root>/plugin.json` 读。
 */
/**
 * 浏览器 bundle 的编译期常量替换：Vite lib 模式**不会**自动替换 `process.env.NODE_ENV`
 * （而 `@floating-ui/react` 等被打进插件包的依赖在模块顶层就读 `process.env.NODE_ENV`），
 * 浏览器里根本没有 `process`，不替换会导致打开插件页时报 `process is not defined`。
 */
export const PLUGIN_BUILD_DEFINE = {
  'process.env.NODE_ENV': JSON.stringify('production'),
  'process.env': '{}'
}

export async function fizzPluginPreset(opts = {}) {
  const root = resolve(opts.root ?? process.cwd())
  const id = typeof opts.id === 'string' && opts.id.trim() ? opts.id.trim() : readPluginId(root)
  const entry =
    opts.entry ??
    ['client.tsx', 'client.ts', 'client.jsx'].map((name) => join(root, name)).find(existsSync)
  if (!entry) {
    throw new Error(
      `${root} 里找不到前端入口（client.tsx / client.ts / client.jsx）`
    )
  }
  return {
    root,
    publicDir: false,
    logLevel: 'warn',
    define: { ...PLUGIN_BUILD_DEFINE },
    plugins: [await hostShimPlugin(), opts.splitting ? splitBundlePlugin({ id, root }) : fizzPluginWrapPlugin({ id, root })],
    build: {
      outDir: '.build',
      emptyOutDir: true,
      cssCodeSplit: false,
      minify: true,
      target: 'es2020',
      // 图片 / 字体 / SVG 一律内联成 data URI，产物保持单文件
      assetsInlineLimit: 64 * 1024 * 1024,
      rollupOptions: opts.splitting ? {
        ...PLUGIN_ROLLUP_OPTIONS,
        output: {
          format: 'cjs',
          exports: 'named',
          entryFileNames: 'client-chunks/entry-[hash].js',
          chunkFileNames: chunk => `client-chunks/${chunk.name.replace(/[^A-Za-z0-9_-]/g, '_')}-[hash].js`,
          dynamicImportInCjs: true
        }
      } : PLUGIN_ROLLUP_OPTIONS,
      lib: {
        entry,
        formats: [opts.splitting ? 'cjs' : 'iife'],
        name: '__fizzModule',
        fileName: () => 'client.js',
        cssFileName: 'client'
      }
    }
  }
}
