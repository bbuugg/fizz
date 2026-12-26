/**
 * 插件前端 bundle 构建器：把插件的 `client.tsx` / `client.jsx` 打包成 `client.js`。
 *
 * 用法：`npm run build:plugins`（默认构建 `plugins/` 下所有带 `client.tsx` / `client.jsx`
 * 或 `package.json` 里带 `build` 脚本的插件；也可以把目录作为参数传进来）。
 *
 * 宿主契约（宿主 shim / 外壳 / 校验）的唯一实现在 `scripts/plugin-vite-preset.mjs`，
 * 插件自己的 `vite.config.ts` 也复用同一份 preset。
 *
 * 三条模式：
 * 1. 项目模式（默认）：`client.tsx` / `client.ts` / 带 `export` 的 `client.jsx`
 *    → Vite 打成单文件 IIFE 并套上 `window.__FIZZ_PLUGIN__(...)` 外壳；
 * 2. 自定义构建：插件根 `package.json` 有 `scripts.build` → 直接跑 `npm run build`
 *    （Vue / Svelte / 自定义 Vite 配置等），只校验产物是否满足契约；
 * 3. 轻量模式（兼容旧写法）：`client.jsx` 里没有 `export`、直接写 `window.__FIZZ_PLUGIN__`。
 *
 * 产物硬约束：单文件、无顶层 import/export、顶层同步注册、React 只用宿主那一份。
 */
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build as viteBuild } from 'vite'
import {
  hostShimPlugin,
  PLUGIN_BUILD_DEFINE,
  PLUGIN_ROLLUP_OPTIONS,
  readPluginId,
  validateBundle,
  wrapBundle
} from './plugin-vite-preset.mjs'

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

/** 用 Vite 把入口打包成单文件 IIFE（write:false），返回 JS 代码与抽出的 CSS */
async function bundleWithVite(dir, entryFile) {
  const result = await viteBuild({
    configFile: false,
    root: dir,
    publicDir: false,
    logLevel: 'warn',
    define: { ...PLUGIN_BUILD_DEFINE },
    plugins: [await hostShimPlugin()],
    build: {
      write: false,
      emptyOutDir: false,
      cssCodeSplit: false,
      minify: true,
      target: 'es2020',
      // 图片 / 字体 / SVG 一律内联成 data URI，产物保持单文件
      assetsInlineLimit: 64 * 1024 * 1024,
      rollupOptions: PLUGIN_ROLLUP_OPTIONS,
      lib: {
        entry: resolve(dir, entryFile),
        formats: ['iife'],
        name: '__fizzModule',
        fileName: () => 'client.js',
        cssFileName: 'client'
      }
    }
  })
  const outputs = Array.isArray(result)
    ? result.flatMap((item) => item.output ?? [])
    : result.output ?? []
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
