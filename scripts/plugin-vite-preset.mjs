/**
 * 插件前端构建的共享 Vite preset（宿主契约的唯一实现处）。
 *
 * 两份消费方：
 * 1. 仓库内的 `scripts/build-plugin-client.mjs`（批量 / 旧轻量 / 自定义构建模式）；
 * 2. 插件自己的 `vite.config.ts`：
 *
 * ```ts
 * import { defineConfig } from 'vite'
 * import { fizzPluginPreset } from '../../scripts/plugin-vite-preset.mjs'
 *
 * export default defineConfig(() => fizzPluginPreset({ root: import.meta.dirname }))
 * ```
 *
 * 它负责把普通 React 源码打成宿主能直接 `new Function` 执行的单文件 `client.js`：
 * - 单文件 IIFE，无顶层 `import` / `export`；
 * - `react` / `react-dom` / `@fizz/ui/*` / `cn` / `MonacoEditor` / `useDragResize`
 *   映射到宿主注入的 `host`，不重复打包 React；
 * - 其它 npm 依赖（如 `three`）正常从插件根 `node_modules` 解析并打进产物；
 * - CSS 自动内联成 `host.injectStyle('<css>')`；
 * - 顶层同步注册 `window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => ...)`；
 * - 构建产物先落 `.build/`，校验通过后再写成插件根的 `client.js`。
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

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
  'date-picker': ['DatePicker'],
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
  'settings-navigation': [
    'SettingsActionRow',
    'SettingsChoiceList',
    'SettingsChoiceSheet',
    'SettingsDetailHeader',
    'SettingsGroup',
    'SettingsNavList',
    'SettingsPage',
    'SettingsRow',
    'SettingsSectionGroup',
    'SettingsSubpageHeader',
    'SettingsSwitchRow',
    'SettingsValueRow'
  ],
  skeleton: ['Skeleton'],
  spinner: ['Spinner'],
  switch: ['Switch'],
  table: ['Table', 'TableBody', 'TableCell', 'TableHead', 'TableHeader', 'TableRow'],
  tabs: ['Tabs', 'TabsContent', 'TabsList', 'TabsTrigger'],
  textarea: ['Textarea'],
  popover: [
    'Popover',
    'PopoverAnchor',
    'PopoverContent',
    'PopoverDescription',
    'PopoverHeader',
    'PopoverPanelHeader',
    'PopoverTitle',
    'PopoverTrigger'
  ],
  calendar: ['Calendar', 'CalendarDayButton'],
  'toggle-group': ['ToggleGroup', 'ToggleGroupItem'],
  tooltip: ['Tooltip', 'TooltipTrigger', 'TooltipContent', 'TooltipProvider'],
  chart: [
    'ChartContainer',
    'ChartTooltip',
    'ChartTooltipContent',
    'ChartLegend',
    'ChartLegendContent'
  ],
  trace: [
    'Trace',
    'TraceCollapsibleTrigger',
    'TraceDescription',
    'TraceIcon',
    'TraceLine',
    'TraceTitle'
  ]
}

async function rechartsExportNames() {
  try {
    const mod = await import('recharts')
    return Object.keys(mod).filter(
      (name) => /^[A-Za-z_$][\w$]*$/.test(name) && !RESERVED_WORDS.has(name) && !name.startsWith('__')
    )
  } catch {
    return []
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
 * shim 里引用的 `__FIZZ_HOST__` 由构建产物最外层的
 * `window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => {...})` 提供。
 */
export async function hostShimPlugin() {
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
    ],
    [
      '@fizz/agent-kit/shared/components/SegmentedToggle',
      'export const SegmentedToggle = __FIZZ_HOST__.SegmentedToggle;'
    ]
  ])
  for (const [subpath, names] of Object.entries(HOST_UI_SHIMS)) {
    shims.set(`@fizz/ui/${subpath}`, hostUiShimCode(names))
  }
  shims.set('recharts', rechartsShimCode(await rechartsExportNames()))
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
  return code
}

/** 套上宿主契约外壳：`window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => { ...; return module })` */
export function wrapBundle(id, code, css) {
  const lines = [
    `/* 由 plugin-vite-preset 生成，别手改 —— 改 client.tsx */`,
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

/**
 * 把 Vite 的 `.build/` 产物收口成插件根的 `client.js`。
 *
 * 放在 `closeBundle`：此时 JS / CSS 资产都已落盘，读出 CSS 内联进外壳、校验后
 * 清掉中间目录。失败直接抛错，Vite 以非 0 退出。
 */
function fizzPluginWrapPlugin({ id, root }) {
  const outDir = join(root, '.build')
  return {
    name: 'fizz-plugin-wrap',
    closeBundle() {
      const jsFile = join(outDir, 'client.js')
      const cssFile = join(outDir, 'client.css')
      if (!existsSync(jsFile)) return
      const code = readFileSync(jsFile, 'utf8')
      const css = existsSync(cssFile) ? readFileSync(cssFile, 'utf8') : ''
      const finalCode = wrapBundle(id, code, css)
      const outFile = join(root, 'client.js')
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
 * 返回完整的 Vite 配置（异步：要读取宿主 React 的导出名）。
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
    plugins: [await hostShimPlugin(), fizzPluginWrapPlugin({ id, root })],
    build: {
      outDir: '.build',
      emptyOutDir: true,
      cssCodeSplit: false,
      minify: true,
      target: 'es2020',
      // 图片 / 字体 / SVG 一律内联成 data URI，产物保持单文件
      assetsInlineLimit: 64 * 1024 * 1024,
      lib: {
        entry,
        formats: ['iife'],
        name: '__fizzModule',
        fileName: () => 'client.js',
        cssFileName: 'client'
      }
    }
  }
}
