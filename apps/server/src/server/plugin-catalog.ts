/**
 * 插件库（随产品分发的 `plugins/`）的只读扫描。
 *
 * 这里的插件**不自动安装**：扫描结果只用于「安装插件 → 从插件库安装」弹窗列表和
 * 按 id 服务端侧拷贝安装。真正被加载 / 挂载的插件一律来自用户级根（见 `plugin-roots.ts`）。
 *
 * 插件库成员由 `plugins/builtin-plugins.json`（JSON 白名单）决定：只有列出的目录算内置
 * 插件，`plugins/` 下的其它目录（例如以 git submodule 挂入的候选仓库）一律忽略。
 */
import { readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import semver from 'semver'
import { scanPluginRoot } from '@fizz/plugin/loader'
import type { PluginCatalogItem, PluginCandidate } from '@fizz/plugin'
import { PLUGIN_CATALOG_MARKER, resolvePluginCatalogDir } from './builtin-dirs'
import { discoverServerPlugins } from './plugin-roots'

/** 清单条目是插件目录名（约定与 manifest.id 相同），校验规则与插件 id 一致 */
const CATALOG_ENTRY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * 读插件库的内置插件白名单（`builtin-plugins.json`）。
 *
 * 文件缺失或内容非法时返回空集合：宁可没有内置插件，也不把整个 `plugins/` 当成插件库
 * （那里可能挂着开发用的候选仓库）。
 */
export function readPluginCatalogAllowlist(catalogDir: string): Set<string> {
  let raw: string
  try {
    raw = readFileSync(join(catalogDir, PLUGIN_CATALOG_MARKER), 'utf8')
  } catch {
    return new Set()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    console.warn(`[plugin-catalog] ${PLUGIN_CATALOG_MARKER} 不是合法 JSON，忽略插件库`)
    return new Set()
  }
  const plugins = (parsed as { plugins?: unknown } | null)?.plugins
  if (!Array.isArray(plugins)) {
    console.warn(`[plugin-catalog] ${PLUGIN_CATALOG_MARKER} 缺少 plugins 数组，忽略插件库`)
    return new Set()
  }
  const names = new Set<string>()
  for (const item of plugins) {
    if (typeof item === 'string' && CATALOG_ENTRY_RE.test(item)) names.add(item)
    else console.warn(`[plugin-catalog] ${PLUGIN_CATALOG_MARKER} 含非法插件名：${String(item)}`)
  }
  return names
}

async function scanCatalogCandidates(): Promise<Array<PluginCandidate<'catalog'>>> {
  const catalogDir = resolvePluginCatalogDir()
  if (!catalogDir) return []
  const allowlist = readPluginCatalogAllowlist(catalogDir)
  if (allowlist.size === 0) return []
  const root = { source: 'catalog' as const, dir: catalogDir }
  const candidates = await scanPluginRoot(root)
  const rootDir = resolve(catalogDir)
  // 目录名可以不同于 manifest.id，但安装按 id 建目录；同 id 只认第一个（scanPluginRoot 已按 id 排序）
  const seen = new Set<string>()
  return candidates.filter((item) => {
    // 白名单按顶层目录名匹配（scanPluginRoot 只扫根目录的直接子目录）
    const rel = relative(rootDir, resolve(item.dir))
    const dirName = rel.split(sep)[0]
    if (!dirName || rel.startsWith('..') || !allowlist.has(dirName)) return false
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

/** 同列表展示和更新提交共用，非法/缺失版本不能推断为可更新。 */
export function isNewerPluginVersion(candidate: string | undefined, installed: string | undefined): boolean {
  return Boolean(candidate && installed && semver.valid(candidate) && semver.valid(installed) && semver.gt(candidate, installed))
}

export async function listPluginCatalog(): Promise<PluginCatalogItem[]> {
  const candidates = await scanCatalogCandidates()
  const installed = new Map((await discoverServerPlugins()).map((item) => [item.id, item]))
  return candidates.map((item) => {
    const current = installed.get(item.id)
    const installedVersion = current?.manifest?.version
    return {
      id: item.id,
      name: item.name,
      ...(item.manifest.description ? { description: item.manifest.description } : {}),
      ...(item.manifest.tags ? { tags: item.manifest.tags } : {}),
      ...(item.manifest.i18n ? { i18n: item.manifest.i18n } : {}),
      ...(item.manifest.version ? { version: item.manifest.version } : {}),
      ...(item.manifest.icon ? { icon: item.manifest.icon } : {}),
      installed: Boolean(current),
      ...(installedVersion ? { installedVersion } : {}),
      updateAvailable: isNewerPluginVersion(item.manifest.version, installedVersion)
    }
  })
}

/**
 * 按稳定 id 在候选目录里反查（绝不接受客户端传的绝对路径）。
 * 额外校验候选目录直接位于 catalogDir 之下，防异常目录项越界。
 */
export async function getCatalogPluginCandidate(
  pluginId: string
): Promise<PluginCandidate<'catalog'> | undefined> {
  if (typeof pluginId !== 'string' || !pluginId.trim()) return undefined
  const id = pluginId.trim()
  const catalogDir = resolvePluginCatalogDir()
  if (!catalogDir) return undefined
  const root = resolve(catalogDir)
  const candidate = (await scanCatalogCandidates()).find((item) => item.id === id)
  if (!candidate) return undefined
  const candidateDir = resolve(candidate.dir)
  if (candidateDir === root || !candidateDir.startsWith(root + sep)) return undefined
  return candidate
}
