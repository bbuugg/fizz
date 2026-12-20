/**
 * 插件前端 bundle 构建器：把插件的 `client.tsx` / `client.jsx` 打包成 `client.js`。
 *
 * 用法：`npm run build:plugins`（默认构建 `plugins/` 下所有带 `client.tsx` / `client.jsx`
 * 或 `package.json` 里带 `build` 脚本的插件；也可以把目录作为参数传进来）。
 *
 * ## 三条模式
 *
 * 1. **项目模式（默认，插件根下直接放源码）**：`client.tsx`（或 `client.ts` / 带 `export`
 *    的 `client.jsx`）→ 用仓库自带的 Vite 打包成单文件 IIFE，外面包上宿主契约：
 *    ```js
 *    window.__FIZZ_PLUGIN__('<id>', (__FIZZ_HOST__) => { ...bundle...; return module })
 *    ```
 *    源码按正常 React 项目写 `import { useState } from 'react'`：
 *    - `react` / `react/jsx-runtime` / `react-dom` 被映射到宿主注入的 `host`（避免双 React）；
 *    - `@fizz/ui/*` 映射到宿主 `host.ui` 的原语（Button / Dialog / Select …）；
 *    - `@fizz/agent-kit/shared/lib/utils` 映射到宿主 `host.lib.cn`；
 *    - 其余 npm 依赖从插件目录自己的 `node_modules` 解析（先在插件目录 `npm install`），
 *      被打进 `client.js` —— 所以 `node_modules` 只在构建期存在，不需要随插件分发；
 *    - 构建产出的 CSS 会自动内联成 `host.injectStyle('<css>')`（停用/热更新时宿主自动摘掉）。
 * 2. **自定义构建**：插件根的 `package.json` 声明了 `scripts.build` → 直接跑它（Vue /
 *    Svelte / webpack / 自己的 Vite 配置都走这条）。产物 `client.js` 必须自己调用
 *    `window.__FIZZ_PLUGIN__(id, (host) => ({ render, dispose? }))`（见 SKILL 3.7）。
 * 3. **轻量模式（兼容旧写法）**：`client.jsx` 里没有 `export`、直接写
 *    `window.__FIZZ_PLUGIN__(...)` → 沿用 tsc 经典 JSX 转换，不打包依赖。
 *
 * ## 产物硬约束
 *
 * - 单文件、**不能有顶层 `import` / `export`**（要能塞进 `new Function(code)`）；
 * - 顶层**同步**注册（异步注册宿主等不到）；
 * - React 只能用宿主那一份（shim 已处理；源码自己另打一份 React 会直接报错）。
 */
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build as viteBuild } from 'vite'

/** 没给目录 = 扫描 `plugins/` 下所有有前端源码或 `package.json` 构建脚本的插件 */
function defaultTargets() {
  const root = resolve('plugins')
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((item) => {
      if (!item.isDirectory()) return false
      const dir = join(root, item.name)
      if (['client.tsx', 'client.ts', 'client.jsx'].some((name) => existsSync(join(dir, name)))) {
        return true
      }
      const pkg = readPackageJson(dir)
      return Boolean(pkg?.scripts?.build)
    })
    .map((item) => join('plugins', item.name))
}

function readPackageJson(dir) {
  const file = join(dir, 'package.json')
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`读不懂 ${file}：${err instanceof Error ? err.message : String(err)}`)
  }
}

function readPluginId(dir) {
  const file = join(dir, 'plugin.json')
  if (!existsSync(file)) throw new Error(`缺少 plugin.json（${file}）`)
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  const id = typeof manifest?.id === 'string' ? manifest.id.trim() : ''
  if (!id) throw new Error(`plugin.json 里缺少 id（${file}）`)
  return id
}

/** 校验产物满足宿主的加载约束 */
function validateBundle(file, label) {
  if (!existsSync(file)) throw new Error(`${label}：没有产出 client.js`)
  const code = readFileSync(file, 'utf8')
  const leaked = code.match(/^\s*(import|export)\s/m)
  if (leaked) {
    throw new Error(`${label}：产物里有 import/export，无法进 new Function。修改源码或打包配置后再试`)
  }
  if (!code.includes('__FIZZ_PLUGIN__')) {
    throw new Error(
      `${label}：产物里没有调用 window.__FIZZ_PLUGIN__(...)（自定义构建需要自己写这层外壳，见 SKILL 3.7）`
    )
  }
  return code
}

/** 宿主 React 的命名导出清单（构建期从仓库安装的 react 上取，取不到就用兜底列表） */
const FALLBACK_REACT_EXPORTS = [
  'Children',
  'Component',
  'Fragment',
  'Profiler',
  'PureComponent',
  'StrictMode',
  'Suspense',
  'cloneElement',
  'createContext',
  'createElement',
  'createRef',
  'forwardRef',
  'isValidElement',
  'lazy',
  'memo',
  'startTransition',
  'use',
  'useActionState',
  'useCallback',
  'useContext',
  'useDebugValue',
  'useDeferredValue',
  'useEffect',
  'useId',
  'useImperativeHandle',
  'useInsertionEffect',
  'useLayoutEffect',
  'useMemo',
  'useOptimistic',
  'useReducer',
  'useRef',
  'useState',
  'useSyncExternalStore',
  'useTransition',
  'version'
]

const RESERVED_WORDS = new Set([
  'default',
  'class',
  'function',
  'var',
  'let',
  'const',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'new',
  'delete',
  'typeof',
  'instanceof',
  'in',
  'of',
  'void',
  'yield',
  'await',
  'async',
  'this',
  'super',
  'import',
  'export',
  'extends',
  'static',
  'enum',
  'null',
  'true',
  'false'
])

async function reactExportNames() {
  try {
    const mod = await import('react')
    const names = new Set(FALLBACK_REACT_EXPORTS)
    for (const name of Object.keys(mod)) {
      if (
        /^[A-Za-z_$][\w$]*$/.test(name) &&
        !RESERVED_WORDS.has(name) &&
        !name.startsWith('__')
      ) {
        names.add(name)
      }
    }
    return [...names].sort()
  } catch {
    return FALLBACK_REACT_EXPORTS
  }
}

/** `@fizz/ui/<模块>` → 宿主 `host.ui` 里对应组件名（与 plugin-client.ts 的模块表一一对应） */
const HOST_UI_SHIMS = {
  badge: ['Badge'],
  button: ['Button'],
  card: [
    'Card',
    'CardAction',
    'CardContent',
    'CardDescription',
    'CardFooter',
    'CardHeader',
    'CardTitle'
  ],
  dialog: [
    'Dialog',
    'DialogClose',
    'DialogContent',
    'DialogDescription',
    'DialogFooter',
    'DialogHeader',
    'DialogTitle'
  ],
  input: ['Input'],
  label: ['Label'],
  progress: ['Progress'],
  'scroll-area': ['ScrollArea'],
  select: ['Select', 'SelectContent', 'SelectItem', 'SelectTrigger', 'SelectValue'],
  separator: ['Separator'],
  skeleton: ['Skeleton'],
  spinner: ['Spinner'],
  switch: ['Switch'],
  table: ['Table', 'TableBody', 'TableCell', 'TableHead', 'TableHeader', 'TableRow'],
  tabs: ['Tabs', 'TabsContent', 'TabsList', 'TabsTrigger'],
  textarea: ['Textarea']
}

/** 生成 React 模块 shim：所有导出都指向宿主那一份 React */
function reactShimCode(names) {
  const lines = [
    'const __R = __FIZZ_HOST__.React;',
    'export default __R;'
  ]
  for (const name of names) {
    lines.push(`export const ${name} = __R.${name};`)
  }
  return lines.join('\n')
}

/** 生成 JSX runtime shim（自动 JSX 转换用；不用打包一份 react/jsx-runtime） */
function jsxRuntimeShimCode() {
  return `const __R = __FIZZ_HOST__.React;
export const Fragment = __R.Fragment;
function create(type, props, key) {
  const input = props || {};
  const out = {};
  let children;
  for (const k in input) {
    if (k === 'children') children = input[k];
    else if (k === 'key') continue;
    else out[k] = input[k];
  }
  if (key !== undefined && key !== null) out.key = key;
  return children !== undefined ? __R.createElement(type, out, children) : __R.createElement(type, out);
}
export const jsx = (type, props, key) => create(type, props, key);
export const jsxs = jsx;
export const jsxDEV = jsx;`
}

/** 生成 ReactDOM shim（只暴露宿主那一份） */
function reactDomShimCode() {
  return `const __RD = __FIZZ_HOST__.ReactDOM;
export default __RD;
export const createPortal = __RD.createPortal;
export const flushSync = __RD.flushSync;
export const version = __RD.version;`
}

/** 生成某个 `@fizz/ui/*` 模块的 shim */
function hostUiShimCode(names) {
  return [
    'const __ui = __FIZZ_HOST__.ui;',
    ...names.map((name) => `export const ${name} = __ui.${name};`)
  ].join('\n')
}

/** 生成 `@fizz/agent-kit/shared/lib/utils` 的 shim */
function hostCnShimCode() {
  return 'export const cn = __FIZZ_HOST__.lib.cn;'
}

/**
 * Vite 插件：把 React / ReactDOM / `@fizz/ui/*` / `cn` 的 import 指到虚拟 shim 模块。
 *
 * shim 里引用的 `__FIZZ_HOST__` 由构建产物最外层的 `window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => {...})`
 * 提供（见 `wrapBundle`）；`evaluateBundle` 调用 factory(host) 时它就在作用域里。
 */
async function hostShimPlugin() {
  const reactNames = await reactExportNames()
  const shims = new Map([
    ['react', reactShimCode(reactNames)],
    ['react/jsx-runtime', jsxRuntimeShimCode()],
    ['react/jsx-dev-runtime', jsxRuntimeShimCode()],
    ['react-dom', reactDomShimCode()],
    ['@fizz/agent-kit/shared/lib/utils', hostCnShimCode()],
    [
      '@fizz/agent-kit/features/files/MonacoEditor',
      'const __M = __FIZZ_HOST__.MonacoEditor;\nexport default __M;'
    ],
    [
      '@fizz/agent-kit/shared/components/ResizeHandle',
      'export const useDragResize = __FIZZ_HOST__.useDragResize;'
    ]
  ])
  for (const [subpath, names] of Object.entries(HOST_UI_SHIMS)) {
    shims.set(`@fizz/ui/${subpath}`, hostUiShimCode(names))
  }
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

/** 用 Vite 把入口打包成单文件 IIFE（write:false），返回 JS 代码与抽出的 CSS */
async function bundleWithVite(dir, entryFile) {
  const result = await viteBuild({
    configFile: false,
    root: dir,
    publicDir: false,
    logLevel: 'warn',
    plugins: [await hostShimPlugin()],
    // lib 模式下不需要处理 index.html，也不会读插件自己的 vite.config（自定义构建走 package.json）
    build: {
      write: false,
      emptyOutDir: false,
      cssCodeSplit: false,
      minify: true,
      target: 'es2020',
      // 图片 / 字体 / SVG 一律内联成 data URI，产物保持单文件
      assetsInlineLimit: 64 * 1024 * 1024,
      lib: {
        entry: resolve(dir, entryFile),
        formats: ['iife'],
        name: '__fizzModule',
        fileName: () => 'client.js',
        cssFileName: 'client'
      }
    }
  })
  const outputs = Array.isArray(result) ? result.flatMap((item) => item.output ?? []) : result.output ?? []
  const chunks = outputs.filter((item) => item.type === 'chunk')
  const cssParts = outputs
    .filter((item) => item.type === 'asset' && item.fileName.endsWith('.css'))
    .map((item) => String(item.source ?? ''))
  const others = outputs.filter(
    (item) => item.type === 'asset' && !item.fileName.endsWith('.css')
  )
  if (others.length) {
    throw new Error(
      `有资源没能内联进单文件：${others.map((item) => item.fileName).join('、')}。` +
        '把图片/字体改成 data URI 再构建'
    )
  }
  if (chunks.length !== 1) {
    throw new Error(`期望产出 1 个 JS chunk，实际 ${chunks.length} 个（动态 import 需要改成静态）`)
  }
  return {
    code: chunks[0].code,
    css: cssParts.join('\n'),
    exports: Array.isArray(chunks[0].exports) ? chunks[0].exports : []
  }
}

/** 套上宿主契约外壳：`window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => { ...; return module })` */
function wrapBundle(id, code, css) {
  const lines = [
    `/* 由 scripts/build-plugin-client.mjs 生成，别手改 —— 改 client.tsx / client.jsx */`,
    `window.__FIZZ_PLUGIN__(${JSON.stringify(id)}, (__FIZZ_HOST__) => {`
  ]
  if (css) lines.push(`  __FIZZ_HOST__.injectStyle(${JSON.stringify(css)});`)
  lines.push(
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

/** 自定义构建：跑插件目录的 `npm run build`（Vue / Svelte / 自定义 Vite 配置走这条） */
function runCustomBuild(dir) {
  // Windows 下直接 execFile .cmd 在 Node 20+ 会 EINVAL（CVE-2024-27980 的防护），走 shell 的
  // 字面量命令最稳（命令是写死的，不含外部输入）
  execSync('npm run build', { cwd: dir, stdio: 'inherit' })
}

/** 旧轻量模式：直接写 `window.__FIZZ_PLUGIN__` 的 `client.jsx`，用仓库自带的 tsc 做 JSX 转换 */
function compileLegacyJsx(dir) {
  const src = join(dir, 'client.jsx')
  const out = join(dir, '.build')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const tsc = resolve('node_modules/typescript/bin/tsc')
  execFileSync(
    process.execPath,
    [
      tsc,
      '--ignoreConfig',
      '--jsx',
      'react',
      '--allowJs',
      '--target',
      'es2020',
      '--module',
      'es2020',
      '--outDir',
      out,
      src
    ],
    { stdio: 'inherit' }
  )
  const built = readFileSync(join(out, 'client.js'), 'utf8')
  const leaked = built.match(/^\s*(import|export)\s/m)
  if (leaked) {
    rmSync(out, { recursive: true, force: true })
    throw new Error(`${dir}/client.jsx 里有 import/export：请改写成模块（export render）走项目模式`)
  }
  writeFileSync(
    join(dir, 'client.js'),
    `/* 由 scripts/build-plugin-client.mjs 生成，别手改 —— 改 client.jsx */\n${built}`
  )
  rmSync(out, { recursive: true, force: true })
}

async function buildOne(dir) {
  const absDir = resolve(dir)
  const pkg = readPackageJson(absDir)
  const hasCustomBuild = Boolean(pkg?.scripts?.build)

  // 1) 自定义构建脚本优先（Vue/Svelte/自定义打包配置）
  if (hasCustomBuild) {
    runCustomBuild(absDir)
    validateBundle(join(absDir, 'client.js'), dir)
    console.log(`built ${join(dir, 'client.js')} (custom build)`)
    return
  }

  const tsx = ['client.tsx', 'client.ts'].find((name) => existsSync(join(absDir, name)))
  const jsx = existsSync(join(absDir, 'client.jsx')) ? 'client.jsx' : undefined
  const entry = tsx ?? jsx
  if (!entry) {
    console.log(`skip ${dir}（没有 client.tsx / client.jsx，也没有 package.json 的 build 脚本）`)
    return
  }

  // 2) 轻量模式：client.jsx 里直接写 window.__FIZZ_PLUGIN__，没有 export
  if (entry === 'client.jsx') {
    const source = readFileSync(join(absDir, entry), 'utf8')
    if (!/^\s*export\s/m.test(source) && source.includes('__FIZZ_PLUGIN__')) {
      compileLegacyJsx(absDir)
      validateBundle(join(absDir, 'client.js'), dir)
      console.log(`built ${join(dir, 'client.js')} (legacy jsx)`)
      return
    }
  }

  // 3) 项目模式：Vite 打包 + 宿主模块 shim + CSS 内联
  const id = readPluginId(absDir)
  let bundle
  try {
    bundle = await bundleWithVite(absDir, entry)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(
      `${dir} 构建失败：${message}\n` +
        '如果报的是找不到模块：第三方依赖要装进这个插件目录的 node_modules（在插件目录运行 npm install）'
    )
  }
  if (!bundle.exports.includes('render') && !bundle.exports.includes('default')) {
    throw new Error(
      `${dir}/${entry} 没有导出 render：请写 \`export function render(surfaceId, ctx) { ... }\`` +
        '（或 `export default { render }`）'
    )
  }
  const finalCode = wrapBundle(id, bundle.code, bundle.css)
  const outFile = join(absDir, 'client.js')
  writeFileSync(outFile, finalCode)
  validateBundle(outFile, dir)
  console.log(
    `built ${join(dir, 'client.js')} (${(finalCode.length / 1024).toFixed(1)} KB${
      bundle.css ? `, css ${(bundle.css.length / 1024).toFixed(1)} KB` : ''
    })`
  )
}

const dirs = process.argv.slice(2)
const targets = dirs.length ? dirs : defaultTargets()
if (targets.length === 0) {
  console.log('没有找到需要构建的插件前端（client.tsx / client.jsx / package.json build）')
}
for (const dir of targets) {
  try {
    await buildOne(dir)
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  }
}
