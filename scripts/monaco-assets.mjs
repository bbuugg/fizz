/**
 * Monaco 静态资源（`node_modules/monaco-editor/min`）的 Vite 插件。
 *
 * 以前由 `scripts/copy-monaco.cjs` 在每次 dev / build 前把 17MB 的 `min` 拷进各端
 * `public/monaco-editor`：
 * - 源码树里凭空多出 4 份生成物（web / desktop 那两份还被误提交进了 git）；
 * - 每改一次界面、每次 dev 启动都要扫这些文件；
 * - `apps/mobile/dist-server` 这种用不到 Monaco 的产物也会被顺带塞一份。
 *
 * 现在直接把 `node_modules/monaco-editor/min` 当作资源源：
 * - **dev**：`configureServer` 中间件按 `/monaco-editor/*` 直接从 `min` 读文件（不落盘），
 *   同时提供 MV3 需要的 `vs/worker-map.json` 与 `vs/worker-proxy.js`；
 * - **build**：`writeBundle` 只往本次构建的 `outDir/monaco-editor` 写一份，源码树
 *   `public/` 不再产生任何生成物。产物仍是自包含的（web 静态托管 / desktop asar /
 *   extension 包 / APK assets 各自带所需资源）。
 *
 * 运行时请求路径仍由 `packages/agent-kit/src/shared/lib/monaco-loader.ts` 决定：
 * http 页面用根路径 `/monaco-editor/vs`（desktop 的 `file://` 用相对 `document.baseURI`）。
 * 因此 mobile 的 hosted 版（`base=/m/`）现在也走同源根路径、由 server 的 web 产物提供，
 * 用 `emit: false` 不再往 `dist-server` 里写这份根本不会被请求的副本。
 */
import {
  createReadStream,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const MONACO_ROOT = join(REPO_ROOT, 'node_modules', 'monaco-editor')
const SRC = join(MONACO_ROOT, 'min')
const PUBLIC_PREFIX = '/monaco-editor/'

/**
 * 生成物模式号：改「拷贝后处理」逻辑（比如 worker shim 的写法）时 +1。
 * 只用于 build 的增量跳过（`--watch` 时不重复拷 17MB），dev 每次都直接从源目录读。
 */
const COPY_SCHEMA = 3

const CONTENT_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
}

function readMonacoVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(MONACO_ROOT, 'package.json'), 'utf-8'))
    return pkg.version || 'unknown'
  } catch {
    return 'unknown'
  }
}

function markerOf() {
  return `${readMonacoVersion()}+schema${COPY_SCHEMA}`
}

/**
 * CSP 严格环境（Chrome 扩展 MV3）需要的两份替代品。
 *
 * monaco 的 worker 是「blob 包一层」：`new Worker(URL.createObjectURL(new Blob([
 * "importScripts('<真实 worker 文件>')..."])))`。worker 本体是同源文件
 * `vs/assets/*.worker-*.js`，blob 只是引导壳 —— 但 MV3 扩展页面的 CSP **不允许**
 * `worker-src blob:`（Chrome 直接拒装："Insecure CSP value \"blob:\" in directive
 * 'worker-src'"）。
 *
 * 1. `vs/assets/worker-map.json`：带哈希的 worker 文件名 → 语义名（哈希随版本变，
 *    只能现扫）；
 * 2. `vs/worker-proxy.js`：同源经典脚本壳，从查询串 `?u=` 读目标地址，语义与 blob
 *    壳逐行一致。
 *
 * 消费方在 `packages/agent-kit/src/features/files/MonacoEditor.tsx`（只在
 * `chrome-extension://` 下生效）。web / desktop / mobile 继续走 monaco 原生 blob 壳。
 */
function workerShims() {
  const assetsDir = join(SRC, 'vs', 'assets')
  if (!existsSync(assetsDir)) return null
  const map = {}
  for (const file of readdirSync(assetsDir)) {
    const m = /^(editor|json|css|html|ts)\.worker-[\w-]+\.js$/.exec(file)
    if (m) map[m[1]] = `assets/${file}`
  }
  if (Object.keys(map).length === 0) return null
  const proxy = `/*
 * Monaco worker 的同源代理壳（scripts/monaco-assets.mjs 生成，勿手改）。
 *
 * 与 monaco 自带的 blob 壳语义一致：注册 trustedTypes 策略 -> importScripts 目标 worker
 * -> 发 ready 握手。区别只有一处 —— 这里是**同源文件**（worker-src 'self' 可放行），
 * 而 blob 在 MV3 扩展页面的 CSP 下被 Chrome 禁掉。目标地址从查询串 ?u= 读（绝对地址、
 * 由宿主按 worker-map.json 算好），同源才放行，防滥用。
 */
const requested = new URLSearchParams(self.location.search).get('u')
if (!requested || !requested.startsWith(self.location.origin + '/')) {
  throw new Error('monaco-worker-proxy: 非同源的目标地址被拒绝：' + requested)
}
globalThis.workerttPolicy = globalThis.trustedTypes?.createPolicy('defaultWorkerFactory', {
  createScriptURL: (value) => value
})
importScripts(requested)
globalThis.postMessage({ type: 'vscode-worker-ready' })
`
  return {
    'vs/worker-map.json': `${JSON.stringify(map, null, 2)}\n`,
    'vs/worker-proxy.js': proxy
  }
}

function writeCspWorkerShim(dest) {
  const shims = workerShims()
  if (!shims) return
  const vsDir = join(dest, 'vs')
  if (!existsSync(vsDir)) return
  for (const [rel, content] of Object.entries(shims)) {
    writeFileSync(join(dest, rel), content)
  }
}

function resolveMonacoFile(pathname) {
  const rel = pathname.slice(PUBLIC_PREFIX.length)
  if (!rel) return null
  let decoded
  try {
    decoded = decodeURIComponent(rel)
  } catch {
    return null
  }
  const file = resolve(SRC, decoded)
  if (file !== SRC && !file.startsWith(SRC + sep)) return null
  return file
}

function contentTypeOf(file) {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
}

function serveDevMonaco(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  if (!req.url) return next()
  let pathname
  try {
    pathname = new URL(req.url, 'http://localhost').pathname
  } catch {
    return next()
  }
  if (!pathname.startsWith(PUBLIC_PREFIX)) return next()

  const shims = workerShims()
  if (shims) {
    const rel = pathname.slice(PUBLIC_PREFIX.length)
    if (Object.hasOwn(shims, rel)) {
      const body = shims[rel]
      res.statusCode = 200
      res.setHeader('Content-Type', contentTypeOf(rel))
      res.setHeader('Cache-Control', 'no-cache')
      if (req.method === 'HEAD') return res.end()
      return res.end(body)
    }
  }

  const file = resolveMonacoFile(pathname)
  if (!file || !existsSync(file)) return next()
  let stat
  try {
    stat = statSync(file)
  } catch {
    return next()
  }
  if (!stat.isFile()) return next()

  res.statusCode = 200
  res.setHeader('Content-Type', contentTypeOf(file))
  res.setHeader('Content-Length', String(stat.size))
  // dev 下源目录随 monaco 升级变化，不让浏览器缓存旧文件
  res.setHeader('Cache-Control', 'no-cache')
  if (req.method === 'HEAD') return res.end()
  const stream = createReadStream(file)
  stream.on('error', (error) => {
    if (!res.headersSent) next(error)
    else res.destroy(error)
  })
  stream.pipe(res)
}

function copyMonacoTo(dest) {
  if (!existsSync(SRC)) {
    console.warn('[monaco-assets] 未找到 monaco-editor，请先执行 npm install。跳过：', SRC)
    return
  }
  const marker = markerOf()
  const markerPath = join(dest, '.monaco-version')
  if (existsSync(markerPath) && readFileSync(markerPath, 'utf-8').trim() === marker) {
    return
  }
  if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  cpSync(SRC, dest, { recursive: true })
  writeCspWorkerShim(dest)
  writeFileSync(markerPath, marker)
  console.log(`[monaco-assets] 已写入 monaco-editor/min@${readMonacoVersion()} → ${dest}`)
}

/**
 * @param {{ emit?: boolean }} [options]
 * @returns {import('vite').Plugin}
 */
export function monacoAssets(options = {}) {
  const { emit = true } = options
  let outDir = ''

  return {
    name: 'fizz-monaco-assets',
    configResolved(config) {
      outDir = config.build.outDir
    },
    configureServer(server) {
      server.middlewares.use(serveDevMonaco)
    },
    writeBundle(outputOptions) {
      if (!emit) return
      const dir = outputOptions.dir ?? outDir
      if (!dir) return
      copyMonacoTo(resolve(dir, 'monaco-editor'))
    }
  }
}
