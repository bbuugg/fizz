/**
 * 打包前暂存内置插件：只把 `plugins/builtin-plugins.json` 里列出的插件拷进目标目录。
 * 桌面端（`--out apps/desktop/out/builtin-plugins`）与 Docker 构建共用这一份脚本。
 *
 * `plugins/` 下还挂着候选仓库（git submodule），它们只是开发用的源码，不能随安装包 / 镜像
 * 分发；清单是唯一真源——不在清单里的目录一律忽略。清单里列了但目录不存在或没有
 * `plugin.json` 时直接报错，避免悄悄打出一个缺插件的包。
 *
 * 每个插件只拷源码（与仓库约定一致）：跳过 `node_modules` / `.build` / `.git`。
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CATALOG_FILE = 'builtin-plugins.json'
const ENTRY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SKIP_SEGMENTS = new Set(['node_modules', '.build', '.git'])

/** 读 `plugins/builtin-plugins.json`，返回内置插件的目录名（去重、校验格式）。 */
export function readBuiltinPluginNames(repoRoot) {
  const file = join(repoRoot, 'plugins', CATALOG_FILE)
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`无法读取内置插件清单 ${file}：${err instanceof Error ? err.message : String(err)}`)
  }
  const plugins = parsed?.plugins
  if (!Array.isArray(plugins) || plugins.some((name) => typeof name !== 'string' || !ENTRY_RE.test(name))) {
    throw new Error(`${file} 格式错误：需要 { "plugins": ["<目录名>", ...] }`)
  }
  return [...new Set(plugins)]
}

/** 把清单列出的插件与清单文件本身拷进 `outDir`，返回拷了哪些插件。 */
export function stageBuiltinPlugins({ repoRoot, outDir }) {
  const names = readBuiltinPluginNames(repoRoot)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  for (const name of names) {
    const src = join(repoRoot, 'plugins', name)
    if (!existsSync(join(src, 'plugin.json'))) {
      throw new Error(`内置插件清单列出了 ${name}，但 ${src} 不存在或缺少 plugin.json`)
    }
    cpSync(src, join(outDir, name), {
      recursive: true,
      filter: (path) => {
        const rel = relative(src, path).replaceAll('\\', '/')
        if (!rel) return true
        return !rel.split('/').some((part) => SKIP_SEGMENTS.has(part))
      }
    })
  }
  cpSync(join(repoRoot, 'plugins', CATALOG_FILE), join(outDir, CATALOG_FILE))
  return names
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (isMain) {
  const outArg = process.argv[process.argv.indexOf('--out') + 1]
  if (!process.argv.includes('--out') || !outArg) throw new Error('需要 --out <目录>')
  const here = dirname(fileURLToPath(import.meta.url))
  const repoRoot = resolve(here, '..')
  const outDir = resolve(process.cwd(), outArg)
  const names = stageBuiltinPlugins({ repoRoot, outDir })
  console.log(`[stage-builtin-plugins] ${names.length} 个内置插件 → ${relative(repoRoot, outDir)}：${names.join(', ')}`)
}
