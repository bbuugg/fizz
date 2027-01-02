/**
 * 插件发现与加载（Cordis 风格：磁盘目录即插件，无需编译）。
 *
 * 与 `config.ts` 一样是 **Node-only 子路径**（`@fizz/plugin/loader`），
 * 刻意不从这里导出到核心 index —— 免得只想用 Core 的调用方（尤其前端）吃进 jiti / fs。
 *
 * 发现规则（镜像技能根的形态，根目录由 `standardPluginRoots` 给出）：
 * - 根目录下的每个**目录**是一个候选插件，必须有 `plugin.json` 指定入口；
 * - 根目录里散装的 `.ts` / `.js` 不认（单文件插件已不再支持）；
 * - 跳过点号开头的目录。
 *
 * 配置：每个根目录可选一份 `plugins.yml`（解析见 `config.ts`），按 **相对路径** 匹配，
 * 给对应插件补 `config` / 覆盖 `enabled`；未列入的默认启用。
 *
 * 加载：用 jiti **直接跑 TS/JS 源码**（`moduleCache:false`，缓存由本模块自己管），
 * 入口归一化成 Core 的 `Plugin`（默认导出：函数 / 类 / `{ apply }` 对象）。
 */
import { parsePluginDataTransferDeclarations } from './plugin-data'
import { parsePluginPalette } from './plugin-palette'
import { promises as fs, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { createJiti } from 'jiti'
import { readPluginsFile, type PluginEntry } from './config'
import { validateSettingItems, type PluginUiDeclaration } from './services/ui'
import { isolatedPlugin } from './process-host'
import { pluginBreaker, pluginsSafeMode } from './resilience'
import { activationPolicy } from './activation'
export { pluginBreaker, pluginsSafeMode, withDeadline } from './resilience'
export { stopPluginProcesses, pluginProcessRss } from './process-host'
import type {
  Plugin,
  PluginCandidate,
  PluginClientManifest,
  PluginCommandDeclaration,
  PluginDescriptor,
  PluginFileOpenerDeclaration,
  PluginManifest,
  PluginManifestI18n,
  PluginObject,
  PluginRoot,
  PluginRuntimeMode,
  PluginSettings,
  PluginStaticSurface,
  StandardPluginSource
} from './types'

/** 插件入口文件的扩展名（与 Pi agent 一致：TS 源码直接跑） */
const ENTRY_EXT = new Set(['.ts', '.js'])

/** 插件目录里的描述文件（唯一接口判据） */
export const PLUGIN_MANIFEST_FILE = 'plugin.json'
/** 当前宿主只认这一版接口 */
export const PLUGIN_API_VERSION = 1

const MANIFEST_FIELDS = new Set([
  'id',
  'name',
  'version',
  'apiVersion',
  'entry',
  'icon',
  'description',
  'tags',
  'i18n',
  'author',
  'client',
  'dependencies',
  'engines',
  'runtime',
  'settings',
  'eager',
  'requires',
  'activationEvents',
  'idleTimeoutMs',
  'supportsRemote',
  'containerPrompt',
  'dataTransfer'
])
const PLUGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const ICON_MIME_BY_EXT: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
}
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/
/** 前端 bundle 只认这两种扩展名（浏览器能直接吃） */
const CLIENT_EXT = new Set(['.js', '.mjs'])
/**
 * 由宿主别名提供、插件不许自带的包（唯一真源，`HOST_SHARED_PACKAGES` 从它派生）。
 * 两个处都要用：别名映射（加载期）+ dependencies 校验（发现期）。
 * `ws` 给需要自建 WebSocket 服务的插件使用（如视频会议的内置信令监听）。
 */
const HOST_ALIAS_PACKAGES = new Set(['zod', '@fizz/plugin/tool-definition', '@earendil-works/pi-ai', 'ws'])
/** npm 包名（含 scope）；故意比 npm 官方校验松一点，但挡掉 URL / `file:` / 路径 */
const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
/**
 * 依赖版本号只允许 semver 区间的字符：`^` `~` `>` `<` `=` `*` `x` `||` ` - ` `1.2.3`。
 * 挡掉 `file:` / `link:` / `git+https:` / `npm:` —— 那几种能读本机任意路径、或绕过 registry，
 * 等于给插件一个「从任意来源拉代码并执行」的后门（依赖代码是照常在进程内跑的）。
 */
const SEMVER_RANGE_RE = /^[\s\d.xX*^~<>|=+-]{1,64}$/

/** 目录内相对路径校验（入口 / 前端 bundle 共用） */
function normalizeRelPath(raw: unknown, allowedExt: Set<string>): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim().replace(/\\/g, '/')
  if (!value || value.startsWith('/') || value.includes('\0')) return null
  const parts = value.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return null
  if (!allowedExt.has(extname(value).toLowerCase())) return null
  if (value.toLowerCase().endsWith('.d.ts')) return null
  return parts.join('/')
}

/** 入口路径必须是目录内相对路径、是 .ts / .js、且不许跳出目录 */
function normalizeEntryPath(raw: unknown): string | null {
  return normalizeRelPath(raw, ENTRY_EXT)
}

/**
 * 清单里允许的面种类：**只有 `view`**。
 *
 * 早先允许 `activityBar` / `sider`（一个插件占一颗图标 + 一份侧栏），结果图标栏被插件数量
 * 撑满、每个插件还要用户自己记「哪颗图标是哪个插件」。现在入口统一是活动栏那颗「插件」：
 * 侧栏是插件列表，点插件在 `PanelView` 里开标签页 —— 所以清单里只能声明标签页。
 */
const SURFACE_KINDS = new Set(['view'])
const SURFACE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/**
 * 校验 `manifest.client`。
 *
 * 三条硬要求，都是为了「前端拿到的是**已经能跑的东西**」：
 * - `entry` 必须是 `.js` / `.mjs`：宿主不做运行时转译（见 types.ts 的说明）；
 * - `surfaces` 的 `kind` 只认宿主认识的那三种（`activityBar` / `sider` / `view`），
 *   写错一个字的后果是「插件装了但界面一片空白」，不如直接在发现阶段报出来；
 * - 声明了 `surfaces` 却没给 `entry` 的插件没有意义（谁都不会渲染它），一并拒。
 */
function parseClientManifest(raw: unknown): {
  client: PluginClientManifest
  clientEntry?: string
} | null {
  if (raw === undefined) return null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('client 必须是一个对象（{ "entry": "client.js", "surfaces": [] }）')
  }
  const record = raw as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (key !== 'entry' && key !== 'surfaces' && key !== 'activity' && key !== 'fileOpeners' && key !== 'commands' && key !== 'palette') {
      throw new Error(`client 里有未知字段「${key}」`)
    }
  }
  let clientEntry: string | undefined
  if (record.entry !== undefined) {
    clientEntry = normalizeRelPath(record.entry, CLIENT_EXT) ?? undefined
    if (!clientEntry) throw new Error('client.entry 不合法：必须是目录内的 .js / .mjs 相对路径')
  }
  const rawSurfaces = record.surfaces
  if (rawSurfaces !== undefined && !Array.isArray(rawSurfaces)) {
    throw new Error('client.surfaces 必须是数组')
  }
  const list = (rawSurfaces as unknown[] | undefined) ?? []
  if (list.length > 32) throw new Error('client.surfaces 最多 32 个')
  const surfaces: PluginStaticSurface[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('client.surfaces 的每一项必须是对象')
    }
    const surface = item as Record<string, unknown>
    for (const key of Object.keys(surface)) {
      if (key === 'opens') {
        throw new Error(
          'client.surfaces 不再有 opens：插件不占图标栏，点插件默认打开 order 最小的那个面'
        )
      }
      if (!['kind', 'id', 'title', 'icon', 'order', 'placement', 'statusBarSide', 'replacesSettings', 'widget'].includes(key)) {
        throw new Error(`client.surfaces 里有未知字段「${key}」`)
      }
    }
    const kind = typeof surface.kind === 'string' ? surface.kind.trim() : ''
    if (!SURFACE_KINDS.has(kind)) {
      throw new Error(
        `client.surfaces 的 kind 只能是 view（收到「${kind}」）：插件不再占图标栏、也没有自己的侧栏，` +
          '入口统一是活动栏那颗「插件」——点插件就在主区域开标签页'
      )
    }
    const surfaceId = typeof surface.id === 'string' ? surface.id.trim() : ''
    if (!SURFACE_ID_RE.test(surfaceId)) throw new Error('client.surfaces 的 id 不合法')
    // 同一种面里 id 必须唯一：bundle 用 id 认领渲染函数，重名等于后一个永远渲染不出来
    const dedupeKey = `${kind}:${surfaceId}`
    if (seen.has(dedupeKey)) throw new Error(`client.surfaces 里有重复的 ${kind}/${surfaceId}`)
    seen.add(dedupeKey)
    const title = typeof surface.title === 'string' ? surface.title.trim() : ''
    if (!title || title.length > 100) throw new Error(`client.surfaces「${surfaceId}」的 title 不合法`)
    const icon = typeof surface.icon === 'string' ? surface.icon.trim() : ''
    if (icon && icon.length > 100_000) throw new Error(`client.surfaces「${surfaceId}」的 icon 太大`)
    let order: number | undefined
    if (surface.order !== undefined) {
      if (typeof surface.order !== 'number' || !Number.isFinite(surface.order)) {
        throw new Error(`client.surfaces「${surfaceId}」的 order 必须是数字`)
      }
      order = Math.round(surface.order)
    }
    const statusBarSide = surface.statusBarSide
    if (statusBarSide !== undefined && (surface.placement !== 'statusBar' || (statusBarSide !== 'left' && statusBarSide !== 'right'))) {
      throw new Error(`client.surfaces「${surfaceId}」的 statusBarSide 仅用于 statusBar，且只能是 left 或 right`)
    }
    let placement: PluginStaticSurface['placement'] | undefined
    if (surface.placement !== undefined) {
      const placements = ['tab', 'sidebar', 'sidePanel', 'composer', 'settings', 'statusBar', 'overlay', 'desktop-widget', 'subpage'] as const
      const matched = placements.find((item) => item === surface.placement)
      if (!matched) {
        throw new Error(`client.surfaces「${surfaceId}」的 placement 只能是 ${placements.join('、')}`)
      }
      placement = matched
    }
    let replacesSettings: boolean | string[] | undefined
    if (surface.replacesSettings !== undefined) {
      if (typeof surface.replacesSettings === 'boolean') {
        if (surface.replacesSettings && placement !== 'settings') {
          throw new Error(`client.surfaces「${surfaceId}」的 replacesSettings 只能用于 placement: settings`)
        }
        replacesSettings = surface.replacesSettings
      } else if (Array.isArray(surface.replacesSettings)) {
        if (surface.replacesSettings.length > 128) {
          throw new Error(`client.surfaces「${surfaceId}」的 replacesSettings 最多 128 个字段 id`)
        }
        const ids: string[] = []
        for (const raw of surface.replacesSettings) {
          if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 128) {
            throw new Error(`client.surfaces「${surfaceId}」的 replacesSettings 元素必须是非空字段 id 字符串`)
          }
          const id = raw.trim()
          if (!ids.includes(id)) ids.push(id)
        }
        if (ids.length > 0) {
          if (placement !== 'settings') {
            throw new Error(`client.surfaces「${surfaceId}」的 replacesSettings 只能用于 placement: settings`)
          }
          replacesSettings = ids
        }
      } else {
        throw new Error(`client.surfaces「${surfaceId}」的 replacesSettings 必须是布尔值或字段 id 数组`)
      }
    }
    let widget: PluginStaticSurface['widget']
    if (surface.widget !== undefined) {
      const raw = surface.widget
      if (placement !== 'desktop-widget' || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('widget 必须是 desktop-widget 面上的配置对象')
      }
      widget = {}
      for (const [key, value] of Object.entries(raw)) {
        if (key === 'defaultSize') {
          const size = value as { width: number; height: number }
          if (!size || Object.keys(size).length !== 2 || ![size.width, size.height].every(n => Number.isInteger(n) && n >= 64 && n <= 4096)) {
            throw new Error('widget.defaultSize 的 width 和 height 必须是 64–4096 的整数')
          }
          widget.defaultSize = { width: size.width, height: size.height }
        } else if (key === 'clickThrough' && (value === 'auto' || value === 'always' || value === 'never')) {
          widget.clickThrough = value
        } else if ((key === 'transparent' || key === 'alwaysOnTop' || key === 'draggable' || key === 'resizable') && typeof value === 'boolean') {
          widget[key] = value
        } else throw new Error(`widget 配置项「${key}」不合法`)
      }
    }
    surfaces.push({
      ...(widget ? { widget } : {}),
      kind: kind as PluginStaticSurface['kind'],
      id: surfaceId,
      title,
      ...(icon ? { icon } : {}),
      ...(order === undefined ? {} : { order }),
      ...(placement ? { placement } : {}),
      ...(statusBarSide ? { statusBarSide } : {}),
      ...(replacesSettings ? { replacesSettings } : {})
    })
  }

  let activity: PluginClientManifest['activity']
  if (record.activity !== undefined) {
    if (!record.activity || typeof record.activity !== 'object' || Array.isArray(record.activity)) {
      throw new Error('client.activity 必须是一个对象')
    }
    const act = record.activity as Record<string, unknown>
    for (const key of Object.keys(act)) {
      if (!['id', 'title', 'icon', 'surfaceId'].includes(key)) {
        throw new Error(`client.activity 里有未知字段「${key}」`)
      }
    }
    const title = typeof act.title === 'string' ? act.title.trim() : ''
    if (!title || title.length > 100) throw new Error('client.activity 的 title 不合法')
    const surfaceId = typeof act.surfaceId === 'string' ? act.surfaceId.trim() : ''
    const target = surfaces.find((s) => s.id === surfaceId)
    if (!surfaceId || !target || target.placement !== 'sidebar') {
      throw new Error(
        `client.activity.surfaceId 必须指向一个 placement 为 sidebar 的面（收到「${surfaceId}」）`
      )
    }
    const idRaw = typeof act.id === 'string' ? act.id.trim() : ''
    if (idRaw && !SURFACE_ID_RE.test(idRaw)) throw new Error('client.activity 的 id 不合法')
    const icon = typeof act.icon === 'string' ? act.icon.trim() : ''
    if (icon && !icon.startsWith('data:image/')) {
      throw new Error('client.activity.icon 必须是 data:image/* 的 data URI')
    }
    if (icon.length > 64_000) throw new Error('client.activity.icon 太大（请控制在 64KB 以内）')
    activity = {
      ...(idRaw ? { id: idRaw } : {}),
      title,
      ...(icon ? { icon } : {}),
      surfaceId
    }
  }
  const fileOpeners = parseFileOpeners(record.fileOpeners, surfaces)
  const commands = parseCommands(record.commands)
  const palette = parsePluginPalette(record.palette, surfaces)
  if ((surfaces.length || activity || fileOpeners.length) && !clientEntry) {
    throw new Error('client.entry 不合法：声明了界面 / 活动栏 / 文件打开器时必须给 .js / .mjs 相对路径')
  }
  return {
    client: {
      ...(clientEntry ? { entry: clientEntry } : {}),
      ...(surfaces.length ? { surfaces } : {}),
      ...(activity ? { activity } : {}),
      ...(fileOpeners.length ? { fileOpeners } : {}),
      ...(commands.length ? { commands } : {}),
      ...(palette.length ? { palette } : {})
    },
    ...(clientEntry ? { clientEntry } : {})
  }
}

/** 静态命令按配置过滤，不执行插件代码；未保存时沿用声明的默认值。 */
export function enabledPluginCommands(manifest: PluginManifest, config?: unknown): PluginCommandDeclaration[] {
  const values = config && typeof config === 'object' && !Array.isArray(config) ? config as Record<string, unknown> : {}
  return (manifest.client?.commands ?? []).filter(command => {
    if (!command.enabledSetting) return true
    const setting = manifest.settings?.find(item => item.id === command.enabledSetting)
    return (values[command.enabledSetting] ?? setting?.default) === true
  })
}

const COMMAND_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/

function parseCommands(raw: unknown): PluginCommandDeclaration[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('client.commands 必须是数组')
  if (raw.length > 32) throw new Error('client.commands 最多 32 个')
  const commands: PluginCommandDeclaration[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('client.commands 的每一项必须是对象')
    }
    const record = item as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (!['name', 'title', 'description', 'argsHint', 'noArgs', 'noAttachments', 'requiresFullAccess', 'requiresBuiltinAgent', 'requiresWorkspacePath', 'confirm', 'rpc', 'statusRpc', 'createConversation', 'enabledSetting'].includes(key)) {
        throw new Error(`client.commands 里有未知字段「${key}」`)
      }
    }
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!COMMAND_NAME_RE.test(name)) throw new Error('client.commands 的 name 不合法')
    if (seen.has(name)) throw new Error(`client.commands 里有重复的命令「${name}」`)
    seen.add(name)
    const title = typeof record.title === 'string' ? record.title.trim() : ''
    if (!title || title.length > 100) throw new Error(`client.commands「${name}」的 title 不合法`)
    const description = typeof record.description === 'string' ? record.description.trim() : ''
    if (!description || description.length > 500) throw new Error(`client.commands「${name}」的 description 不合法`)
    const textField = (key: 'argsHint' | 'rpc' | 'statusRpc' | 'enabledSetting'): string | undefined => {
      if (record[key] === undefined) return undefined
      if (typeof record[key] !== 'string' || !record[key].trim()) {
        throw new Error(`client.commands「${name}」的 ${key} 必须是非空字符串`)
      }
      return (record[key] as string).trim()
    }
    const boolField = (key: 'noArgs' | 'noAttachments' | 'requiresFullAccess' | 'requiresBuiltinAgent' | 'requiresWorkspacePath' | 'createConversation'): boolean | undefined => {
      if (record[key] === undefined) return undefined
      if (typeof record[key] !== 'boolean') throw new Error(`client.commands「${name}」的 ${key} 必须是布尔值`)
      return record[key] as boolean
    }
    let confirm: PluginCommandDeclaration['confirm']
    if (record.confirm !== undefined) {
      if (!record.confirm || typeof record.confirm !== 'object' || Array.isArray(record.confirm)) {
        throw new Error(`client.commands「${name}」的 confirm 必须是对象`)
      }
      const c = record.confirm as Record<string, unknown>
      for (const key of Object.keys(c)) {
        if (!['title', 'description', 'confirmLabel'].includes(key)) {
          throw new Error(`client.commands「${name}」的 confirm 里有未知字段「${key}」`)
        }
      }
      const confirmTitle = typeof c.title === 'string' ? c.title.trim() : ''
      const confirmDescription = typeof c.description === 'string' ? c.description.trim() : ''
      if (!confirmTitle || !confirmDescription) {
        throw new Error(`client.commands「${name}」的 confirm 需要 title 与 description`)
      }
      const confirmLabel = typeof c.confirmLabel === 'string' && c.confirmLabel.trim() ? c.confirmLabel.trim() : undefined
      confirm = { title: confirmTitle, description: confirmDescription, ...(confirmLabel ? { confirmLabel } : {}) }
    }
    const enabledSetting = textField('enabledSetting')
    const argsHint = textField('argsHint')
    const rpc = textField('rpc')
    const statusRpc = textField('statusRpc')
    const noArgs = boolField('noArgs')
    const noAttachments = boolField('noAttachments')
    const requiresFullAccess = boolField('requiresFullAccess')
    const requiresBuiltinAgent = boolField('requiresBuiltinAgent')
    const requiresWorkspacePath = boolField('requiresWorkspacePath')
    const createConversation = boolField('createConversation')
    commands.push({
      name,
      title,
      description,
      ...(enabledSetting ? { enabledSetting } : {}),
      ...(argsHint ? { argsHint } : {}),
      ...(noArgs !== undefined ? { noArgs } : {}),
      ...(noAttachments !== undefined ? { noAttachments } : {}),
      ...(requiresFullAccess !== undefined ? { requiresFullAccess } : {}),
      ...(requiresBuiltinAgent !== undefined ? { requiresBuiltinAgent } : {}),
      ...(requiresWorkspacePath !== undefined ? { requiresWorkspacePath } : {}),
      ...(confirm ? { confirm } : {}),
      ...(rpc ? { rpc } : {}),
      ...(statusRpc ? { statusRpc } : {}),
      ...(createConversation !== undefined ? { createConversation } : {})
    })
  }
  return commands
}

const FILE_EXT_RE = /^[a-z0-9][a-z0-9+_-]{0,15}$/

function parseFileOpeners(
  raw: unknown,
  surfaces: PluginStaticSurface[]
): PluginFileOpenerDeclaration[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new Error('client.fileOpeners 必须是数组')
  if (raw.length > 32) throw new Error('client.fileOpeners 最多 32 个')
  const out: PluginFileOpenerDeclaration[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('client.fileOpeners 的每一项必须是对象')
    }
    const record = item as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (!['id', 'extensions', 'surfaceId', 'priority', 'preview'].includes(key)) {
        throw new Error(`client.fileOpeners 里有未知字段「${key}」`)
      }
    }
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    if (!SURFACE_ID_RE.test(id)) throw new Error('client.fileOpeners 的 id 不合法')
    if (seen.has(id)) throw new Error(`client.fileOpeners 里有重复的 id「${id}」`)
    seen.add(id)

    if (!Array.isArray(record.extensions) || record.extensions.length === 0 || record.extensions.length > 64) {
      throw new Error(`client.fileOpeners「${id}」的 extensions 必须是 1–64 个扩展名的数组`)
    }
    const extensions: string[] = []
    for (const entry of record.extensions) {
      // 允许写 `.pptx` 或 `PPTX`，统一归一成小写、不带点的形式
      const ext = (typeof entry === 'string' ? entry.trim() : '').replace(/^\.+/, '').toLowerCase()
      if (!FILE_EXT_RE.test(ext)) {
        throw new Error(`client.fileOpeners「${id}」的扩展名不合法：「${String(entry)}」`)
      }
      if (!extensions.includes(ext)) extensions.push(ext)
    }

    const surfaceId = typeof record.surfaceId === 'string' ? record.surfaceId.trim() : ''
    const target = surfaces.find((s) => s.id === surfaceId)
    if (!target || target.placement === 'sidebar' || target.placement === 'settings' || target.placement === 'statusBar' || target.placement === 'overlay' || target.placement === 'desktop-widget') {
      throw new Error(
        `client.fileOpeners「${id}」的 surfaceId 必须指向 client.surfaces 里 placement 非 sidebar / settings / statusBar / overlay / desktop-widget 的面（收到「${surfaceId}」）`
      )
    }

    let priority: number | undefined
    if (record.priority !== undefined) {
      if (typeof record.priority !== 'number' || !Number.isFinite(record.priority)) {
        throw new Error(`client.fileOpeners「${id}」的 priority 必须是数字`)
      }
      priority = Math.round(record.priority)
    }
    if (record.preview !== undefined && typeof record.preview !== 'boolean') {
      throw new Error(`client.fileOpeners「${id}」的 preview 必须是布尔值`)
    }
    out.push({
      id,
      extensions,
      surfaceId,
      ...(record.preview === undefined ? {} : { preview: record.preview as boolean }),
      ...(priority === undefined ? {} : { priority })
    })
  }
  return out
}

/**
 * 校验 `package.json` 的 `dependencies`（服务端运行期依赖的唯一声明来源）。
 *
 * 拒绝 `@fizz/*` 是**必须的**，不是洁癖：宿主的 `ctx` 就是 `@fizz/plugin` 的实例，
 * 插件一旦自带另一份，`ctx instanceof Context` 为假、`ctx.set` 写进另一个世界，
 * 表现是「插件加载了但什么都不生效」——没有任何报错，最难查的一类。
 */
function parseDependencies(raw: unknown): Record<string, string> | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dependencies 必须是 { "包名": "版本区间" } 对象')
  }
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > 64) throw new Error('dependencies 最多 64 项')
  const out: Record<string, string> = {}
  for (const [name, range] of entries) {
    if (!PACKAGE_NAME_RE.test(name)) throw new Error(`dependencies 里的包名不合法：「${name}」`)
    if (name.startsWith('@fizz/')) {
      throw new Error(`dependencies 不能声明宿主的包「${name}」（它由宿主提供，自带一份会让 ctx 分裂）`)
    }
    // Zod / Pi / WebSocket 走宿主别名（见 HOST_SHARED_PACKAGES）：写进 dependencies 也不会生效，
    // 静默忽略比报错更难查 —— 「为什么我锁的版本没起作用」会查一整天。
    if (HOST_ALIAS_PACKAGES.has(name)) {
      throw new Error(`dependencies 不能声明「${name}」：它由宿主提供（别名指向宿主那份），写了也不会生效`)
    }
    if (typeof range !== 'string' || !SEMVER_RANGE_RE.test(range.trim())) {
      throw new Error(`dependencies「${name}」的版本区间不合法（只支持 semver 区间，不支持 file:/git/url）`)
    }
    out[name] = range.trim()
  }
  return Object.keys(out).length ? out : undefined
}

/**
 * 读取插件目录 `package.json` 的 `dependencies`（插件唯一的服务端依赖声明来源）。
 *
 * 前端构建期依赖写同一个 `package.json` 的 `devDependencies`，不在这里读取：
 * 运行期安装走 `npm install --omit=dev`，天然不会装它们。
 *
 * 校验禁止 `@fizz/*` 与宿主 alias 包（Zod / Pi 等），防止把宿主的 `ctx` 或
 * schema 拆成两份。
 */
async function readPackageJsonDependencies(dir: string): Promise<Record<string, string>> {
  let text: string
  try {
    text = await fs.readFile(join(dir, 'package.json'), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw err
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('package.json 不是合法 JSON')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('package.json 必须是一个对象')
  }
  const deps = (raw as Record<string, unknown>).dependencies
  if (deps === undefined) return {}
  try {
    return parseDependencies(deps) ?? {}
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`package.json 的 dependencies 不合法：${msg}`)
  }
}

const MANIFEST_I18N_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
// 命令树翻译按完整路径定位（见 PluginManifestI18n）；/ 只允许出现在命令条目路径中。
const MANIFEST_PALETTE_I18N_KEY_RE = /^palette\.[A-Za-z0-9_.-]+\.item\.[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.(?:title|description)$/

/** 校验 `manifest.i18n`：只认 zh / en，key 为点路径，value 为短字符串 */
function parseManifestI18n(raw: unknown): PluginManifestI18n | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('i18n 必须是对象（{ "en": { "name": "...", "surface.main.title": "..." } }）')
  }
  const record = raw as Record<string, unknown>
  const out: PluginManifestI18n = {}
  for (const [locale, dictRaw] of Object.entries(record)) {
    if (locale !== 'zh' && locale !== 'en') {
      throw new Error(`i18n 只支持 zh / en（收到「${locale}」）`)
    }
    if (!dictRaw || typeof dictRaw !== 'object' || Array.isArray(dictRaw)) {
      throw new Error(`i18n.${locale} 必须是 { "路径": "文案" } 对象`)
    }
    const entries = Object.entries(dictRaw as Record<string, unknown>)
    if (entries.length > 300) throw new Error(`i18n.${locale} 最多 300 条`)
    const dict: Record<string, string> = {}
    for (const [key, value] of entries) {
      if (key.length > 128 || (!MANIFEST_I18N_KEY_RE.test(key) && !MANIFEST_PALETTE_I18N_KEY_RE.test(key))) {
        throw new Error(`i18n.${locale} 的 key 不合法：「${key}」`)
      }
      if (typeof value !== 'string') throw new Error(`i18n.${locale}.${key} 必须是字符串`)
      const text = value.trim()
      if (text.length > 2000) throw new Error(`i18n.${locale}.${key} 太长（上限 2000 字符）`)
      dict[key] = text
    }
    if (Object.keys(dict).length) out[locale] = dict
  }
  return Object.keys(out).length ? out : undefined
}

/** 校验 `manifest.tags`：最多 16 个非空短字符串，去首尾空白并按大小写不敏感去重 */
const PLUGIN_TAG_MAX_COUNT = 16
const PLUGIN_TAG_MAX_LENGTH = 24
function parsePluginTags(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) throw new Error('tags 必须是字符串数组')
  if (raw.length > PLUGIN_TAG_MAX_COUNT) throw new Error(`tags 最多 ${PLUGIN_TAG_MAX_COUNT} 个`)
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') throw new Error('tags 里的每一项都必须是字符串')
    const tag = item.trim()
    if (!tag) throw new Error('tags 里不能有空标签')
    if (tag.length > PLUGIN_TAG_MAX_LENGTH) throw new Error(`标签「${tag}」太长（上限 ${PLUGIN_TAG_MAX_LENGTH} 字符）`)
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
  }
  return out.length ? out : undefined
}

/** `engines.fizz`：作者声明「至少要这个版本的宿主」，不满足就整个不加载 */
function parseEngines(raw: unknown): { fizz?: string } | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('engines 必须是对象（{ "fizz": ">=1.2.0" }）')
  }
  const record = raw as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (key !== 'fizz') throw new Error(`engines 里有未知字段「${key}」`)
  }
  if (record.fizz === undefined) return undefined
  const fizz = typeof record.fizz === 'string' ? record.fizz.trim() : ''
  if (!fizz || !SEMVER_RANGE_RE.test(fizz)) throw new Error('engines.fizz 不合法（semver 区间，如 ">=1.2.0"）')
  return { fizz }
}

/**
 * 读一个插件目录的 `plugin.json` 并校验接口形状。
 *
 * 只要有一项不合格就抛错（调用方决定是跳过还是把原因报给安装者）——
 * **符合接口的目录才会被使用**，不做「缺字段也给默认值」的宽容解析。
 */
export async function readPluginManifest(dir: string): Promise<{
  manifest: PluginManifest
  file: string
  clientFile?: string
}> {
  const manifestPath = join(dir, PLUGIN_MANIFEST_FILE)
  let text: string
  try {
    text = await fs.readFile(manifestPath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`缺少 ${PLUGIN_MANIFEST_FILE}（每个插件必须是一个带描述文件的目录）`)
    }
    throw err
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error(`${PLUGIN_MANIFEST_FILE} 不是合法 JSON`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${PLUGIN_MANIFEST_FILE} 必须是一个对象`)
  }
  const record = raw as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!MANIFEST_FIELDS.has(key)) throw new Error(`${PLUGIN_MANIFEST_FILE} 里有未知字段「${key}」`)
  }
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!PLUGIN_ID_RE.test(id)) {
    throw new Error('id 不合法：要匹配 [A-Za-z0-9][A-Za-z0-9._-]*（最长 64）')
  }
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  if (!name || name.length > 100) throw new Error('name 不合法：要是一个非空字符串（最长 100）')
  const version = typeof record.version === 'string' ? record.version.trim() : ''
  if (!SEMVER_RE.test(version)) throw new Error('version 不合法：要写成 semver（如 1.0.0）')
  if (record.apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(`apiVersion 必须是 ${PLUGIN_API_VERSION}`)
  }
  const entry = normalizeEntryPath(record.entry)
  if (!entry) throw new Error('entry 不合法：必须是目录内的 .ts / .js 相对路径')
  const dirAbs = resolve(dir)
  /*
   * 插件图标：静态声明，支持 `data:image/*` 的 data URI，或插件目录内图片文件的相对路径
   *（如 `icon.svg`）。最终统一转成 data URI 发给前端 —— 一个 `javascript:` 或远程 URL
   * 就会变成「插件列表里那个 <img> 想加载什么就加载什么」。
   */
  const iconRaw = typeof record.icon === 'string' ? record.icon.trim() : ''
  let icon: string | undefined
  if (iconRaw) {
    if (iconRaw.startsWith('data:image/')) {
      if (iconRaw.length > 64_000) throw new Error('icon 太大：data URI 请控制在 64KB 以内')
      icon = iconRaw
    } else {
      const iconAbs = resolve(dirAbs, iconRaw)
      if (iconAbs === dirAbs || !iconAbs.startsWith(dirAbs + sep)) {
        throw new Error('icon 路径跳出了插件目录')
      }
      const mime = ICON_MIME_BY_EXT[extname(iconAbs).toLowerCase()]
      if (!mime) {
        throw new Error('icon 文件扩展名不支持（可用 .svg / .png / .jpg / .jpeg / .webp / .gif / .ico）')
      }
      const iconInfo = await fs.stat(iconAbs).catch(() => null)
      if (!iconInfo?.isFile()) throw new Error(`icon 指向的文件不存在：${iconRaw}`)
      if (iconInfo.size > 48 * 1024) throw new Error('icon 文件太大：请控制在 48KB 以内')
      const buf = await fs.readFile(iconAbs)
      icon = mime === 'image/svg+xml'
        ? `data:image/svg+xml,${encodeURIComponent(buf.toString('utf8'))}`
        : `data:${mime};base64,${buf.toString('base64')}`
      if (icon.length > 64_000) throw new Error('icon 太大：转成 data URI 后请控制在 64KB 以内')
    }
  }
  const description = typeof record.description === 'string' ? record.description.trim() : ''
  const author = typeof record.author === 'string' ? record.author.trim() : ''
  const tags = parsePluginTags(record.tags)
  const file = resolve(dirAbs, entry)
  if (file !== dirAbs && !file.startsWith(dirAbs + sep)) {
    throw new Error('entry 跳出了插件目录')
  }
  const info = await fs.stat(file).catch(() => null)
  if (!info?.isFile()) throw new Error(`entry 指向的文件不存在：${entry}`)

  const clientParsed = parseClientManifest(record.client)
  let clientFile: string | undefined
  if (clientParsed?.clientEntry) {
    const abs = resolve(dirAbs, clientParsed.clientEntry)
    if (abs !== dirAbs && !abs.startsWith(dirAbs + sep)) {
      throw new Error('client.entry 跳出了插件目录')
    }
    const clientInfo = await fs.stat(abs).catch(() => null)
    if (!clientInfo?.isFile()) throw new Error(`client.entry 指向的文件不存在：${clientParsed.clientEntry}`)
    clientFile = abs
  }
  if (record.dependencies !== undefined) {
    throw new Error(
      'plugin.json 不再支持 dependencies 字段：服务端运行期依赖写到插件目录 package.json 的 dependencies，前端构建期依赖写到 devDependencies'
    )
  }
  const packageJsonDeps = await readPackageJsonDependencies(dirAbs)
  const dependencies = Object.keys(packageJsonDeps).length ? packageJsonDeps : undefined
  const engines = parseEngines(record.engines)
  let runtime: PluginRuntimeMode = 'process'
  if (record.runtime !== undefined) {
    if (record.runtime !== 'host' && record.runtime !== 'process') {
      throw new Error('runtime 只能是 host 或 process（缺省 process）')
    }
    runtime = record.runtime
  }
  if (record.eager !== undefined && typeof record.eager !== 'boolean') {
    throw new Error('eager 必须是布尔值')
  }
  if (record.supportsRemote !== undefined && typeof record.supportsRemote !== 'boolean') {
    throw new Error('supportsRemote 必须是布尔值')
  }
  if (record.containerPrompt !== undefined && typeof record.containerPrompt !== 'boolean' &&
      !(Array.isArray(record.containerPrompt) && record.containerPrompt.length <= 128 && record.containerPrompt.every(id => typeof id === 'string' && id.trim().length > 0))) {
    throw new Error('containerPrompt 必须是布尔值或提示词段 id 数组')
  }
  let settings: PluginManifest['settings']
  if (record.settings !== undefined) {
    if (!Array.isArray(record.settings) || record.settings.length > 128) throw new Error('settings 必须是最多 128 项的数组')
    settings = validateSettingItems(record.settings)
  }
  let dataTransfer: PluginManifest['dataTransfer']
  if (record.dataTransfer !== undefined) {
    const parsed = parsePluginDataTransferDeclarations(record.dataTransfer)
    if (parsed.length) dataTransfer = parsed
  }

  for (const command of clientParsed?.client.commands ?? []) {
    if (command.enabledSetting && !settings?.some(item => item.id === command.enabledSetting && item.type === 'boolean')) {
      throw new Error(`命令「${command.name}」的 enabledSetting 必须引用 boolean 设置项`)
    }
  }
  const i18n = parseManifestI18n(record.i18n)
  return {
    manifest: {
      id,
      name,
      version,
      apiVersion: PLUGIN_API_VERSION,
      entry,
      ...(icon ? { icon } : {}),
      ...(description ? { description } : {}),
      ...(tags ? { tags } : {}),
      ...(i18n ? { i18n } : {}),
      ...(author ? { author } : {}),
      ...(clientParsed ? { client: clientParsed.client } : {}),
      ...(dependencies ? { dependencies } : {}),
      ...(engines ? { engines } : {}),
      runtime,
      ...(settings ? { settings } : {}),
      ...(dataTransfer ? { dataTransfer } : {}),
      ...activationPolicy(record, runtime),
      ...(record.supportsRemote === true ? { supportsRemote: true } : {}),
      ...(record.containerPrompt === true || Array.isArray(record.containerPrompt) ? { containerPrompt: record.containerPrompt as true | string[] } : {})
    },
    file,
    ...(clientFile ? { clientFile } : {})
  }
}

/**
 * 一个插件目录的源码指纹：目录内所有文件的相对路径 + mtime + size。
 *
 * 目录式插件可以 `import './helper'`，只盯入口文件的 mtime 会让 helper 改了不生效。
 * 跳过隐藏文件与 `node_modules`（它们不是插件源码，也不该随插件分发）。
 */
export async function pluginSourceSignature(dir: string, server?: Pick<PluginDescriptor, 'file' | 'clientFile'>): Promise<string> {
  const root = resolve(dir)
  const files: string[] = []
  async function walk(current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const full = join(current, entry.name)
      // 仅排除约定的前端专属目录和入口；共享源码仍使两端失效。
      if (server && full !== server.file) {
        const rel = relative(root, full).replaceAll('\\', '/')
        if (full === server.clientFile || /^(?:client\.[jt]sx?|icon\.svg)$/.test(rel)) continue
        if (server.clientFile) {
          const clientRoot = dirname(server.clientFile)
          if (full === join(clientRoot, 'client.manifest.json') || full === join(clientRoot, 'client-chunks')) continue
        }
        if (rel === 'src/client' && !relative(root, server.file).replaceAll('\\', '/').startsWith('src/client/')) continue
      }
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) files.push(full)
    }
  }
  await walk(root)
  const parts: string[] = []
  for (const file of files.sort()) {
    const info = await fs.stat(file).catch(() => null)
    parts.push(`${relative(root, file)}:${info?.mtimeMs ?? 0}:${info?.size ?? 0}`)
  }
  return parts.join('|')
}

/** 只有已安装目录参与发现；插件库只在用户选择安装时读取。 */
export function standardPluginRoots(opts: { home: string }): Array<PluginRoot<StandardPluginSource>> {
  return [{ source: 'user', dir: join(opts.home, '.fizz', 'plugins') }]
}

function candidate<S extends string>(
  root: PluginRoot<S>,
  manifest: PluginManifest,
  file: string,
  dir: string,
  clientFile?: string,
  installedAt?: number
): PluginCandidate<S> {
  return {
    id: manifest.id,
    name: manifest.name,
    manifest,
    file,
    dir,
    root: root.dir,
    source: root.source,
    ...(clientFile ? { clientFile } : {}),
    ...(installedAt ? { installedAt } : {})
  }
}

/** 插件目录的安装时间：优先 birthtime（Windows / macOS / 现代 Linux），不支持时退到 ctime */
async function pluginInstalledAt(dir: string): Promise<number | undefined> {
  const info = await fs.stat(dir).catch(() => null)
  if (!info) return undefined
  const time = info.birthtimeMs || info.ctimeMs || info.mtimeMs
  return time > 0 ? Math.floor(time) : undefined
}

/**
 * 扫一个根目录下的插件目录（目录不存在 = 没有插件，返回空数组，不报错）。
 *
 * **只认目录 + `plugin.json`**：根目录里的散装 `.ts` / `.js` 一律忽略（单文件插件不再支持）。
 * 目录不合格（缺 manifest / 字段非法 / entry 不存在）只打一条警告并跳过。
 */
export async function scanPluginRoot<S extends string>(
  root: PluginRoot<S>
): Promise<Array<PluginCandidate<S>>> {
  let entries
  try {
    entries = await fs.readdir(root.dir, { withFileTypes: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: Array<PluginCandidate<S>> = []
  for (const entry of entries) {
    // `node_modules` 是插件根装依赖后 npm 建的目录（见 deps.ts），不是插件；
    // 不跳过的话每次发现都会对它报一条「缺少 plugin.json」的警告
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    if (!entry.isDirectory()) continue
    const dir = join(root.dir, entry.name)
    try {
      const { manifest, file, clientFile } = await readPluginManifest(dir)
      out.push(candidate(root, manifest, file, dir, clientFile, await pluginInstalledAt(dir)))
    } catch (err) {
      console.warn(`[plugin] 跳过 ${dir}：${err instanceof Error ? err.message : String(err)}`)
    }
  }
  // 发现顺序按 id 稳定排序，免得 readdir 顺序不同导致运行时加载顺序抖动；
  // 展示层（已安装插件列表 / 插件侧栏）再按 installedAt 把新安装的排前面。
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out
}

/** 已安装插件列表的排序：安装时间新的在前，同一时间（或取不到时间）按 id 升序稳定排序 */
export function sortPluginCandidates<T extends { id: string; installedAt?: number }>(list: T[]): T[] {
  return list.sort((a, b) => (b.installedAt ?? 0) - (a.installedAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** 在根目录的 plugins.yml 条目里找匹配这个候选的那条（按 module 相对路径解析） */
function matchEntry(entries: PluginEntry[], rootDir: string, item: PluginCandidate): PluginEntry | undefined {
  for (const entry of entries) {
    if (typeof entry.module !== 'string') continue
    const abs = resolve(rootDir, entry.module)
    if (abs === item.file || abs === item.dir) return entry
  }
  return undefined
}

/**
 * 发现全部插件：扫所有根目录 → 合并各根目录 `plugins.yml` 的配置 / enabled →
 * 叠加**全局**启停偏好。**只读盘，不加载模块**（列表接口用，快且无副作用）。
 *
 * 已安装插件对所有项目生效，开关统一是全局一份（设置 →「插件」）。
 */
export async function discoverPlugins(opts: {
  home: string
  /** 全局启停偏好（缺省 = 全部启用） */
  settings?: PluginSettings
}): Promise<PluginDescriptor[]> {
  const out: PluginDescriptor[] = []
  // 稳定 id 是全局身份：同一个 id 先扫到的赢，后面的跳过并告警
  const seen = new Set<string>()
  const roots = standardPluginRoots(opts)
  for (const root of roots) {
    const disabled = new Set(opts.settings?.disabled ?? [])
    const [candidates, entries] = await Promise.all([
      scanPluginRoot(root),
      readPluginsFile(join(root.dir, 'plugins.yml'))
    ])
    for (const item of candidates) {
      if (seen.has(item.id)) {
        console.warn(`[plugin] 跳过重复 id「${item.id}」：${item.dir}（先扫到的 ${item.id} 已生效）`)
        continue
      }
      seen.add(item.id)
      const entry = matchEntry(entries, root.dir, item)
      const descriptor: PluginDescriptor = {
        ...item,
        enabled: (entry?.enabled ?? true) && !disabled.has(item.id)
      }
      if (entry && 'config' in entry) descriptor.config = entry.config
      out.push(descriptor)
    }
  }
  return out
}

/**
 * 宿主与插件共享的包：插件可以 `import { z } from 'zod'` / `import { defineTool } from '@fizz/plugin/tool-definition'` /
 * `import { WebSocketServer } from 'ws'`，**不管插件文件放在哪**。
 *
 * 为什么需要别名：插件常在 `~/.fizz/plugins` 这种「仓库树之外」的目录里，而 Node 的裸包名
 * 解析是从**插件文件所在目录**往上找 node_modules，所以宿主显式提供工具声明模块、
 * Pi 参数校验、Zod 与 WebSocket 的别名；发行版工具声明模块在 plugin-runner 目录独立构建。
 * 这些宿主共享包不允许再声明为插件 dependencies，防止版本分叉。
 */
const HOST_SHARED_PACKAGES = [...HOST_ALIAS_PACKAGES]

/** 解析宿主自己那份共享包；解析不到（裁剪过的发行版）就不给别名，插件照常报「找不到模块」 */
function hostSharedAliases(): Record<string, string> {
  const req = createRequire(import.meta.url)
  const alias: Record<string, string> = {}
  const here = dirname(fileURLToPath(import.meta.url))
  const helper = [join(here, 'tool-definition.mjs'), join(here, 'plugin-runner/tool-definition.mjs'),
    join(here, '../plugin-runner/tool-definition.mjs')]
    .map(path => path.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2'))
    .find(path => existsSync(path))
  if (helper) alias['@fizz/plugin/tool-definition'] = helper
  for (const name of HOST_SHARED_PACKAGES) {
    if (alias[name]) continue
    try {
      alias[name] = name === '@earendil-works/pi-ai' ? fileURLToPath(import.meta.resolve(name)) : req.resolve(name)
    } catch {
      /* 没装就没有别名 */
    }
  }
  return alias
}

/**
 * jiti 实例：`moduleCache:false` 让 jiti 自己不缓存（模块缓存在本模块的 Map 里管，
 * 这样「同一个插件文件只 apply 一次原对象」可预期）。jiti 也是进程级重物，懒建一次。
 */
let jiti: ReturnType<typeof createJiti> | null = null
function getJiti(): ReturnType<typeof createJiti> {
  if (!jiti) {
    jiti = createJiti(import.meta.url, {
      moduleCache: false,
      interopDefault: true,
      alias: hostSharedAliases()
    })
  }
  return jiti
}

/** 把模块导出归一化成 Core 的 `Plugin`（函数 / 类 / `{ apply }` 对象） */
function normalizeExport(mod: unknown, file: string): Plugin {
  const candidate =
    mod && typeof mod === 'object' && 'default' in mod ? (mod as { default: unknown }).default : mod
  if (typeof candidate === 'function') return candidate as Plugin
  if (
    candidate &&
    typeof candidate === 'object' &&
    typeof (candidate as PluginObject).apply === 'function'
  ) {
    return candidate as Plugin
  }
  throw new Error(`插件 ${file} 的导出不是有效插件（需要函数 / 类 / { apply } 对象）`)
}

/**
 * 已加载的插件模块缓存（key = 入口文件绝对路径）。
 *
 * 记下**整个目录**的源码指纹（见 `pluginSourceSignature`）是为了热重载：每轮对话都会
 * 重新加载插件，目录没变就复用缓存里的对象（同一入口只 import 一次、apply 的是同一个
 * 对象，顶层副作用不会反复跑）；目录里任一文件变了（编辑器存盘 / 改了 helper）就重新
 * import —— 改插件**不必重启服务端**，下一轮对话即是新代码。
 * 值存 Promise 而不是加载结果：晚到的调用能直接搭上还在飞的这次加载，不会各 import 一遍。
 */
interface CachedModule {
  signature: string
  loading: Promise<Plugin>
}
const moduleCache = new Map<string, CachedModule>()

/**
 * 加载一个插件入口文件并归一化成 `Plugin`。
 *
 * 目录指纹没变则复用缓存（并发调用也只 import 一次）；变了就重新 import —— jiti 那边
 * `moduleCache:false`，会重读源码。读盘失败（目录刚被删 / 正在写）时不写缓存，
 * 让下一次调用重新尝试，插件写一半、被挪走都能自愈。
 */
export async function loadPluginModule(file: string): Promise<Plugin> {
  const dir = dirname(file)
  const signature = await pluginSourceSignature(dir)
  const cached = moduleCache.get(file)
  if (signature && cached && cached.signature === signature) {
    return cached.loading
  }
  const loading = getJiti()
    .import(file)
    .then((mod) => normalizeExport(mod, file))
  if (signature) {
    moduleCache.set(file, { signature, loading })
    // 加载失败别把坏结果留在缓存里（否则插件写错一次就永远坏了）：下一轮会再试一次
    loading.catch(() => {
      if (moduleCache.get(file)?.loading === loading) moduleCache.delete(file)
    })
  }
  return loading
}

/**
 * 主动丢掉模块缓存（**安装 / 覆盖安装 / 卸载**时调）。
 *
 * 平时靠目录源码指纹（递归路径 + mtime + size）自动失效（改文件不必重启），但有一种
 * 情况它判不出来：**同一路径上重写了一份内容，而所有文件的 mtime 与大小恰好都没变**。
 * 装完调一下，新代码就必定生效，不用赌时间戳。
 *
 * 不传 file = 全清（插件被卸载时它的条目原本也会自然失效，但清一下更干净；现在目录内任一文件变化都会让缓存失效）。
 */
export function invalidatePluginModule(file?: string): void {
  if (file) moduleCache.delete(file)
  else moduleCache.clear()
}

/** 按 manifest 的 `runtime` 声明选择宿主内加载或独立进程隔离；缺省 `process`。 */
export async function loadPluginDescriptor(item: PluginDescriptor): Promise<Plugin> {
  if (pluginsSafeMode()) throw new Error('安全模式下不加载插件')
  if ((item.manifest.runtime ?? 'process') === 'host') return loadPluginModule(item.file)
  const signature = await pluginSourceSignature(item.dir)
  // 仅作内存比较，不打印配置（可能含密钥）。
  const version = `${signature}|${JSON.stringify(item.config)}`
  pluginBreaker.assertAvailable(item.id, version)
  return isolatedPlugin(item, version)
}

/**
 * 收集插件声明的设置项，按插件 id 归集。
 *
 * 只读 `plugin.json` 的静态 `settings`（含空数组）：不读模块、不执行 `apply()`、不启动
 * 隔离进程，因此停用 / 安全模式 / 源码不可读时也能展示设置表单。
 */
export async function inspectPluginUi(descriptors: PluginDescriptor[]): Promise<{
  /** 插件 id → 它声明的 UI（没有静态 settings 时不出现这个键） */
  ui: Record<string, PluginUiDeclaration>
  errors: string[]
}> {
  const ui: Record<string, PluginUiDeclaration> = {}
  for (const item of descriptors) {
    if (item.manifest.settings !== undefined) {
      ui[item.id] = { settings: item.manifest.settings }
    }
  }
  return { ui, errors: [] }
}
