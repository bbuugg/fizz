/** 独立产物，禁止与 Electron 主 bundle 共享 chunk。 */
import { build } from 'vite'
import { resolve } from 'node:path'
import { findPackageJSON } from 'node:module'
import { cp, mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
const out = process.argv[process.argv.indexOf('--out') + 1]
if (!process.argv.includes('--out') || !out) throw new Error('需要 --out <目录>')
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: resolve(out), emptyOutDir: true, target: 'node22', minify: false, ssr: true,
    lib: { entry: resolve(import.meta.dirname, 'src/process-runner.ts'), formats: ['es'], fileName: () => 'runner.mjs' },
    rollupOptions: {
      output: { entryFileNames: 'runner.mjs', inlineDynamicImports: true },
      external: id => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('@fizz/') && !/^[A-Za-z]:[\\/]/.test(id)
    }
  }
})
// 磁盘插件通过 jiti 加载工具声明；不能依赖仓库 workspace 源码或主 bundle 的导出。
await build({
  configFile: false, publicDir: false,
  build: {
    outDir: resolve(out), emptyOutDir: false, target: 'node22', minify: false, ssr: true,
    lib: { entry: resolve(import.meta.dirname, 'src/tool-definition.ts'), formats: ['es'], fileName: () => 'tool-definition.mjs' },
    rollupOptions: { external: ['zod'], output: { entryFileNames: 'tool-definition.mjs', inlineDynamicImports: true } }
  }
})
// 纯 Node 进程不能读 asar 里的依赖。把实际安装的运行时依赖闭包放进同一解包目录；
// 不下载、不复制 devDependencies，也不依赖开发机的 node_modules 绝对路径。
const seen = new Map()
async function copyPackage(name, from) {
  // Pi 是 import-only 包，require.resolve 会因没有 require 导出而失败。
  const manifestFile = findPackageJSON(name, from)
  if (!manifestFile) throw new Error(`无法定位 runner 依赖 ${name}`)
  const path = dirname(manifestFile)
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
  const source = await realpath(path)
  // 保留 npm 的真实嵌套布局。Pi 的 AWS 依赖可同时安装多个版本，不能强行压成一张平表。
  const segments = source.split(sep)
  const modulesIndex = segments.indexOf('node_modules')
  if (modulesIndex < 0) throw new Error(`runner 依赖不在 node_modules：${source}`)
  const target = resolve(out, ...segments.slice(modulesIndex))
  const previous = seen.get(target)
  if (previous) {
    if (previous !== source) throw new Error(`runner 依赖路径冲突：${target}`)
    return
  }
  seen.set(target, source)
  await mkdir(dirname(target), { recursive: true })
  // npm 包普遍附带 TS 源码、类型声明、文档和示例；独立进程只加载 dist 里的
  // js/mjs/cjs 与静态资源，把这些非运行时文件一并复制会平白撑大安装包。
  const ignoredDirs = new Set(['docs', 'examples', '__tests__', '.yarn'])
  const ignoredExt = /\.(?:[cm]?tsx?|md|markdown|map|tsbuildinfo)$/i
  await cp(source, target, {
    recursive: true,
    filter: file =>
      !file
        .slice(source.length)
        .split(/[\\/]/)
        .some(part => part === 'node_modules' || ignoredDirs.has(part) || ignoredExt.test(part))
  })
  for (const dependency of Object.keys(manifest.dependencies ?? {})) await copyPackage(dependency, join(source, 'package.json'))
}
for (const name of ['jiti', 'js-yaml', '@earendil-works/pi-ai', 'zod', 'ws']) await copyPackage(name, import.meta.url)
