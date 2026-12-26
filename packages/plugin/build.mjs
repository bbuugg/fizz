/** 独立产物，禁止与 Electron 主 bundle 共享 chunk。 */
import { build } from 'vite'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { cp, mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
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
// 纯 Node 进程不能读 asar 里的依赖。把实际安装的运行时依赖闭包放进同一解包目录；
// 不下载、不复制 devDependencies，也不依赖开发机的 node_modules 绝对路径。
const seen = new Map()
async function copyPackage(name, from) {
  const req = createRequire(from)
  let path = dirname(req.resolve(name))
  let manifest
  for (;;) {
    try { const json = JSON.parse(await readFile(join(path, 'package.json'), 'utf8')); if (json.name === name) { manifest = json; break } } catch {}
    const parent = dirname(path)
    if (parent === path) throw new Error(`无法定位 runner 依赖 ${name}`)
    path = parent
  }
  const source = await realpath(path)
  const previous = seen.get(name)
  if (previous) {
    if (previous !== manifest.version) throw new Error(`runner 依赖版本冲突：${name} ${previous} / ${manifest.version}`)
    return
  }
  seen.set(name, manifest.version)
  const target = resolve(out, 'node_modules', name)
  await mkdir(dirname(target), { recursive: true })
  await cp(source, target, { recursive: true, filter: file => !file.slice(source.length).split(/[\\/]/).includes('node_modules') })
  for (const dependency of Object.keys(manifest.dependencies ?? {})) await copyPackage(dependency, join(source, 'package.json'))
}
for (const name of ['jiti', 'js-yaml', 'ai', 'zod', 'ws']) await copyPackage(name, import.meta.url)
