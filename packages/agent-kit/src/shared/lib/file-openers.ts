/**
 * 插件文件格式打开器的匹配与小 store。
 *
 * 独立成零重依赖小模块（只引 react 与 contracts 类型）：`open-file.ts` 这类非 React 入口
 * 要同步判断「这个扩展名有没有插件接管」，不能为此 import `plugin-surfaces.ts` —— 后者会
 * 连带拉进插件 bundle 加载器与 Monaco，在 node 测试或轻量入口里太重。
 *
 * 数据由 `plugin-surfaces.ts` 拉取 `GET /api/plugins/surfaces` 时顺手灌进来；
 * 服务端只下发**已启用**插件的条目，所以这里不再二次查启停状态。
 */
import { useSyncExternalStore } from 'react'
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import type { FileOpenerPreference } from '@fizz/contracts'
import { getFileOpenerDefaults, pruneFileOpenerDefaults, subscribeFileOpenerDefaults, useFileOpenerDefaults } from './file-opener-prefs'

/** 取扩展名（小写、不含点；无扩展名返回空串） */
export function openerExtensionOf(fileNameOrPath: string): string {
  const base = fileNameOrPath.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot < 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase()
}

/**
 * 为文件挑一个打开器：扩展名大小写无关；有效的临时选择 > 用户显式默认 > priority；
 * 同优先级保持入参顺序（服务端已按 priority 降序 + 插件名稳定排序）。
 */
export function findFileOpener(
  fileNameOrPath: string,
  openers: readonly PluginFileOpenerView[],
  selection?: FileOpenerPreference
): PluginFileOpenerView | undefined {
  const ext = openerExtensionOf(fileNameOrPath)
  if (!ext || !openers.length) return undefined
  const matches = matchingFileOpeners(fileNameOrPath, openers)
  for (const pref of [selection, getFileOpenerDefaults()[ext]]) {
    if (!pref) continue
    const selected = matches.find(o => o.pluginId === pref.pluginId && o.id === pref.id)
    if (selected) return selected
  }
  let best: PluginFileOpenerView | undefined
  for (const item of openers) {
    const matched = item.extensions.some((e) => e.toLowerCase() === ext)
    if (!matched) continue
    if (!best || item.priority > best.priority) best = item
  }
  return best
}

/** 列出全部命中项，供打开方式选择器使用。 */
export function matchingFileOpeners(path: string, openers: readonly PluginFileOpenerView[] = getFileOpeners()): PluginFileOpenerView[] {
  const ext = openerExtensionOf(path)
  return ext ? openers.filter(o => o.extensions.some(e => e.toLowerCase() === ext)) : []
}

/** 只认最终胜出的打开器，避免低优先级预览抢走另一个插件的文件。 */
export function findFilePreview(
  path: string,
  openers: readonly PluginFileOpenerView[] = getFileOpeners(),
  selection?: FileOpenerPreference
): PluginFileOpenerView | undefined {
  const opener = findFileOpener(path, openers, selection)
  return opener?.preview ? opener : undefined
}

let current: readonly PluginFileOpenerView[] = []
let loaded = false
const listeners = new Set<() => void>()

export function setFileOpeners(openers: readonly PluginFileOpenerView[] | undefined): void {
  const next = Array.isArray(openers) ? openers : []
  loaded = Array.isArray(openers)
  const unchanged = next.length === current.length && next.every((item, i) => item === current[i])
  current = next
  if (loaded) pruneFileOpenerDefaults(next)
  if (unchanged) return
  for (const listener of listeners) listener()
}

export function getFileOpeners(): readonly PluginFileOpenerView[] {
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

subscribeFileOpenerDefaults(() => {
  if (loaded) pruneFileOpenerDefaults(current)
  for (const listener of listeners) listener()
})

function snapshot(): readonly PluginFileOpenerView[] {
  return current
}

export function useFileOpeners(): readonly PluginFileOpenerView[] {
  useFileOpenerDefaults()
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
